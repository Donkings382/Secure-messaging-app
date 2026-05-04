// In Vitest (Node 22 + OpenSSL 3.5, Windows), globalThis.crypto.subtle has a
// broken PBKDF2 in VM worker threads. Use webcrypto from node:crypto in that
// environment; fall back to globalThis.crypto everywhere else (browser/prod).
// The `process` check is tree-shaken by Vite in browser builds.
let _subtle, _getRandomValues
if (typeof process !== 'undefined' && process.versions?.node) {
  // Node environment — use the explicit webcrypto via createRequire
  // (avoids dynamic import which may not resolve in Vitest VM modules)
  try {
    const { createRequire } = await import('module')
    const require = createRequire(import.meta.url)
    const { webcrypto } = require('crypto')
    _subtle = webcrypto.subtle
    _getRandomValues = (arr) => webcrypto.getRandomValues(arr)
  } catch {
    _subtle = globalThis.crypto.subtle
    _getRandomValues = (arr) => globalThis.crypto.getRandomValues(arr)
  }
} else {
  _subtle = globalThis.crypto.subtle
  _getRandomValues = (arr) => globalThis.crypto.getRandomValues(arr)
}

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
  // In worker threads, TypedArrays may be backed by SharedArrayBuffer.
  // OpenSSL 3 rejects SharedArrayBuffer views — copy both inputs to plain ArrayBuffers.
  const passwordBytes = enc.encode(password)
  const passwordBuf = passwordBytes.buffer.slice(
    passwordBytes.byteOffset, passwordBytes.byteOffset + passwordBytes.byteLength
  )
  const keyMaterial = await _subtle.importKey(
    'raw', passwordBuf, 'PBKDF2', false, ['deriveKey']
  )
  const saltBuf = salt instanceof Uint8Array
    ? salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength)
    : salt
  return _subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBuf, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  )
}

export async function generateKeyMaterial(password) {
  const keyPair = await _subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt']
  )

  const salt = _getRandomValues(new Uint8Array(16))
  const wrappingKey = await deriveWrappingKey(password, salt)

  const iv = _getRandomValues(new Uint8Array(12))
  const wrappedPrivate = await _subtle.wrapKey('pkcs8', keyPair.privateKey, wrappingKey, { name: 'AES-GCM', iv })

  const combined = new Uint8Array(iv.length + wrappedPrivate.byteLength)
  combined.set(iv)
  combined.set(new Uint8Array(wrappedPrivate), iv.length)

  const publicKeyDer = await _subtle.exportKey('spki', keyPair.publicKey)

  return {
    // Blobs sent to / stored on the backend
    public_key: toBase64(publicKeyDer),
    wrapped_private_key: toBase64(combined),
    pbkdf2_salt: toBase64(salt),
    // Live CryptoKey objects kept in memory only
    publicKeyCryptoKey: keyPair.publicKey,
    privateKeyCryptoKey: keyPair.privateKey,
  }
}

// Re-import a base64 SPKI public key as a usable CryptoKey (e.g. after login)
export async function importPublicKey(base64Spki) {
  return _subtle.importKey(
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
    const combined = fromBase64(wrapped_private_key)
    const iv = combined.slice(0, 12)
    const data = combined.slice(12)

    const wrappingKey = await deriveWrappingKey(password, salt)
    return await _subtle.unwrapKey(
      'pkcs8',
      data,
      wrappingKey,
      { name: 'AES-GCM', iv },
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt']
    )
  } catch (err) {
    throw new Error('Failed to unwrap private key — password may be incorrect', { cause: err })
  }
}
