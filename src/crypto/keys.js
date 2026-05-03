const enc = new TextEncoder()

// Loop-based — safe for large RSA key buffers (spread would stack-overflow)
function toBase64(buf) {
  const bytes = new Uint8Array(buf)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

function fromBase64(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function deriveWrappingKey(password, salt) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-KW', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  )
}

export async function generateKeyMaterial(password) {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt']
  )

  const salt = crypto.getRandomValues(new Uint8Array(16))
  const wrappingKey = await deriveWrappingKey(password, salt)

  const wrappedPrivate = await crypto.subtle.wrapKey('pkcs8', keyPair.privateKey, wrappingKey, 'AES-KW')
  const publicKeyDer = await crypto.subtle.exportKey('spki', keyPair.publicKey)

  return {
    // Blobs sent to / stored on the backend
    public_key: toBase64(publicKeyDer),
    wrapped_private_key: toBase64(wrappedPrivate),
    pbkdf2_salt: toBase64(salt),
    // Live CryptoKey objects kept in memory only
    publicKeyCryptoKey: keyPair.publicKey,
    privateKeyCryptoKey: keyPair.privateKey,
  }
}

// Re-import a base64 SPKI public key as a usable CryptoKey (e.g. after login)
export async function importPublicKey(base64Spki) {
  return crypto.subtle.importKey(
    'spki',
    fromBase64(base64Spki),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  )
}

export async function unwrapPrivateKey(wrapped_private_key, pbkdf2_salt, password) {
  if (!wrapped_private_key || !pbkdf2_salt || !password) {
    throw new Error('unwrapPrivateKey: missing required arguments')
  }
  try {
    const salt = fromBase64(pbkdf2_salt)
    const wrappingKey = await deriveWrappingKey(password, salt)
    return await crypto.subtle.unwrapKey(
      'pkcs8',
      fromBase64(wrapped_private_key),
      wrappingKey,
      'AES-KW',
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt']
    )
  } catch (err) {
    throw new Error('Failed to unwrap private key — password may be incorrect', { cause: err })
  }
}
