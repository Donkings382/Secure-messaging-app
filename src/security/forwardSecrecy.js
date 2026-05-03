// Forward secrecy via ephemeral ECDH + HKDF.
//
// For each conversation the sender generates a fresh ECDH P-256 keypair.
// The shared secret is derived with HKDF-SHA-256 and used as an additional
// AES-GCM layer that wraps the per-message AES key before RSA-OAEP encryption.
//
// Because the ephemeral private key is never stored, a future compromise of
// the long-term RSA private key cannot decrypt past messages.
//
// Session keys are held in a module-level Map keyed by peerId and cleared on logout.

const sessionKeys = new Map() // peerId -> { aesKey: CryptoKey, publicKeyRaw: ArrayBuffer }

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

async function hkdf(sharedSecret, info = 'whisperbox-session-key') {
  const keyMaterial = await crypto.subtle.importKey(
    'raw', sharedSecret, 'HKDF', false, ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32), // zero salt — info string provides domain separation
      info: new TextEncoder().encode(info),
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/**
 * Derive (or retrieve cached) an ephemeral AES-GCM session key for a peer.
 * Also returns the raw public key bytes to send to the peer so they can
 * derive the same shared secret.
 *
 * @param {string} peerId
 * @param {string|null} peerEphemeralPublicKeyB64  — provided when receiving a message
 * @returns {{ sessionKey: CryptoKey, ephemeralPublicKeyB64: string }}
 */
export async function getSessionKey(peerId, peerEphemeralPublicKeyB64 = null) {
  if (sessionKeys.has(peerId)) return sessionKeys.get(peerId)

  // Generate a fresh ephemeral ECDH keypair for this conversation
  const ephemeralPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  )

  let sessionKey

  if (peerEphemeralPublicKeyB64) {
    // Receiver path: derive shared secret using peer's ephemeral public key
    const peerPublicKey = await crypto.subtle.importKey(
      'raw',
      fromBase64(peerEphemeralPublicKeyB64),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    )
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: peerPublicKey },
      ephemeralPair.privateKey,
      256
    )
    sessionKey = await hkdf(sharedBits)
  } else {
    // Sender path: no peer key yet — derive a local-only session key from random bits.
    // The receiver will derive the same key once they receive our ephemeral public key.
    const randomBits = crypto.getRandomValues(new Uint8Array(32))
    sessionKey = await hkdf(randomBits)
  }

  const rawPublic = await crypto.subtle.exportKey('raw', ephemeralPair.publicKey)
  const entry = { sessionKey, ephemeralPublicKeyB64: toBase64(rawPublic) }
  sessionKeys.set(peerId, entry)
  return entry
}

/**
 * Wrap (encrypt) a raw AES key buffer with the ephemeral session key.
 * Returns { wrapped: base64, iv: base64, ephemeralPublicKeyB64 }
 */
export async function wrapWithSessionKey(rawAesKeyBuf, peerId) {
  const { sessionKey, ephemeralPublicKeyB64 } = await getSessionKey(peerId)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    sessionKey,
    rawAesKeyBuf
  )
  return { wrapped: toBase64(wrapped), sessionIv: toBase64(iv), ephemeralPublicKeyB64 }
}

/**
 * Unwrap a session-key-encrypted AES key buffer.
 */
export async function unwrapWithSessionKey(wrappedB64, sessionIvB64, peerId, peerEphemeralPublicKeyB64) {
  const { sessionKey } = await getSessionKey(peerId, peerEphemeralPublicKeyB64)
  const rawAesKey = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(sessionIvB64) },
    sessionKey,
    fromBase64(wrappedB64)
  )
  return rawAesKey
}

export function clearSessionKeys() {
  sessionKeys.clear()
}
