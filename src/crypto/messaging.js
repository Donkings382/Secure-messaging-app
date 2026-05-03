// ── Typed errors ─────────────────────────────────────────────────────────────

export class CryptoError extends Error {
  constructor(message, cause) {
    super(message)
    this.name = 'CryptoError'
    this.cause = cause
  }
}

export class DecryptionError extends CryptoError {
  constructor(cause) {
    super('Decryption failed — wrong key or corrupted payload', cause)
    this.name = 'DecryptionError'
  }
}

export class EncryptionError extends CryptoError {
  constructor(cause) {
    super('Encryption failed', cause)
    this.name = 'EncryptionError'
  }
}

// ── Base64 helpers (loop-based — safe for large RSA/AES buffers) ──────────────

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

// ── Guards ────────────────────────────────────────────────────────────────────

function assertCryptoKey(key, label) {
  if (!(key instanceof CryptoKey))
    throw new CryptoError(`${label} is not a CryptoKey — session may not be initialised`)
}

// Validates a string is non-empty base64 before passing to atob,
// preventing DOMException from bypassing the typed error path.
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/
function assertBase64(value, field) {
  if (typeof value !== 'string' || !value || !BASE64_RE.test(value))
    throw new CryptoError(`Payload field '${field}' is not valid base64`)
}

function assertPayload(payload) {
  if (!payload || typeof payload !== 'object')
    throw new CryptoError('Message payload is missing or not an object')
  const required = ['ciphertext', 'iv', 'encryptedKey', 'encryptedKeyForSelf']
  const missing = required.filter((k) => typeof payload[k] !== 'string' || !payload[k])
  if (missing.length)
    throw new CryptoError(`Payload is missing required fields: ${missing.join(', ')}`)
  // Validate base64 encoding of every field up-front
  required.forEach((k) => assertBase64(payload[k], k))
}

function assertPlaintext(v) {
  if (typeof v !== 'string' || !v.trim())
    throw new CryptoError('Plaintext must be a non-empty string')
  if (v.length > 10_000)
    throw new CryptoError('Plaintext exceeds 10 000 character limit')
}

// ── AES-GCM + RSA-OAEP encrypt ───────────────────────────────────────────────

/**
 * Encrypt plaintext for a recipient.
 *
 * Algorithm chain:
 *   plaintext  →  AES-GCM-256 (fresh key + 96-bit IV)  →  ciphertext
 *   AES key    →  [AES-GCM session key (forward secrecy, optional)]
 *   AES key    →  RSA-OAEP (recipient public key)       →  encryptedKey
 *   AES key    →  RSA-OAEP (sender public key)          →  encryptedKeyForSelf
 *
 * @param {string}         plaintext
 * @param {CryptoKey}      recipientPublicKey  RSA-OAEP, usage: encrypt
 * @param {CryptoKey}      senderPublicKey     RSA-OAEP, usage: encrypt
 * @param {CryptoKey|null} sessionKey          AES-GCM ephemeral session key (forward secrecy)
 * @returns {{ ciphertext, iv, encryptedKey, encryptedKeyForSelf }}
 */
export async function encryptMessage(plaintext, recipientPublicKey, senderPublicKey, sessionKey = null) {
  assertPlaintext(plaintext)
  assertCryptoKey(recipientPublicKey, 'recipientPublicKey')
  assertCryptoKey(senderPublicKey, 'senderPublicKey')

  try {
    // 1. Fresh AES-GCM-256 key — never reused, never hardcoded
    const aesKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    )

    // 2. Fresh 96-bit IV — required size for AES-GCM
    const iv = crypto.getRandomValues(new Uint8Array(12))

    // 3. Encrypt plaintext with AES-GCM
    const ciphertextBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      new TextEncoder().encode(plaintext)
    )

    // 4. Export raw AES key for RSA wrapping
    let rawAesKey = await crypto.subtle.exportKey('raw', aesKey)

    // 5. Optional forward-secrecy layer: wrap raw AES key with ephemeral session key
    //    before RSA-OAEP encryption. Even if the RSA private key is later compromised,
    //    past messages remain safe because the ephemeral session key is never persisted.
    if (sessionKey instanceof CryptoKey) {
      const fsIv = crypto.getRandomValues(new Uint8Array(12))
      const wrappedBySession = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: fsIv },
        sessionKey,
        rawAesKey
      )
      // Store the session-wrapped key as the value RSA will encrypt
      rawAesKey = wrappedBySession
    }

    // 6. RSA-OAEP wrap for recipient
    const encryptedKey = await crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      recipientPublicKey,
      rawAesKey
    )

    // 7. RSA-OAEP wrap for self (so sender can read their own sent messages)
    const encryptedKeyForSelf = await crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      senderPublicKey,
      rawAesKey
    )

    return {
      ciphertext: toBase64(ciphertextBuf),
      iv: toBase64(iv),
      encryptedKey: toBase64(encryptedKey),
      encryptedKeyForSelf: toBase64(encryptedKeyForSelf),
    }
  } catch (err) {
    if (err instanceof CryptoError) throw err
    throw new EncryptionError(err)
  }
}

// ── AES-GCM + RSA-OAEP decrypt ───────────────────────────────────────────────

/**
 * Decrypt a received payload.
 *
 * Algorithm chain:
 *   encryptedKey / encryptedKeyForSelf  →  RSA-OAEP (private key)  →  raw AES key
 *   ciphertext + iv                     →  AES-GCM-256              →  plaintext
 *
 * @param {object}    payload      { ciphertext, iv, encryptedKey, encryptedKeyForSelf }
 * @param {CryptoKey} privateKey   RSA-OAEP, usage: decrypt
 * @param {boolean}   isSentByMe   true → use encryptedKeyForSelf
 * @returns {string} plaintext
 */
export async function decryptMessage(payload, privateKey, isSentByMe = false) {
  assertPayload(payload)
  assertCryptoKey(privateKey, 'privateKey')

  const { ciphertext, iv, encryptedKey, encryptedKeyForSelf } = payload

  try {
    // 1. RSA-OAEP unwrap the AES key
    const wrappedAesKey = fromBase64(isSentByMe ? encryptedKeyForSelf : encryptedKey)
    const rawAesKey = await crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      privateKey,
      wrappedAesKey
    )

    // 2. Re-import as AES-GCM-256 key
    const aesKey = await crypto.subtle.importKey(
      'raw',
      rawAesKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    )

    // 3. AES-GCM decrypt
    const plaintextBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv) },
      aesKey,
      fromBase64(ciphertext)
    )

    return new TextDecoder().decode(plaintextBuf)
  } catch (err) {
    if (err instanceof CryptoError) throw err
    throw new DecryptionError(err)
  }
}
