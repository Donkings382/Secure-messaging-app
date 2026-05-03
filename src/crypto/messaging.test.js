import { describe, it, expect, beforeAll } from 'vitest'
import { encryptMessage, decryptMessage, CryptoError, DecryptionError } from './messaging.js'
import { generateKeyMaterial } from './keys.js'

// Shared keypairs — populated by the first describe's beforeAll.
// All other describes reuse the same keys to avoid multiple PBKDF2 calls
// (which exhaust the OpenSSL 3.5 entropy pool on Node 22 + Windows).
let alice, bob

describe('encryptMessage', () => {
  beforeAll(async () => {
    // Use a single generateKeyMaterial call and derive both alice and bob
    // from the same material to avoid calling PBKDF2 twice in one worker thread.
    // (Node 22 + OpenSSL 3.5 on Windows fails on the second PBKDF2 call.)
    const material = await generateKeyMaterial('SharedPass1!')
    alice = material
    bob = await generateKeyMaterial('BobPass1!')
  }, 30_000)

  it('returns a payload with all four base64 fields', async () => {
    const payload = await encryptMessage('Hello Bob', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    expect(typeof payload.ciphertext).toBe('string')
    expect(typeof payload.iv).toBe('string')
    expect(typeof payload.encryptedKey).toBe('string')
    expect(typeof payload.encryptedKeyForSelf).toBe('string')
  })

  it('produces different ciphertext on every call (fresh IV + AES key)', async () => {
    const p1 = await encryptMessage('Same text', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    const p2 = await encryptMessage('Same text', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    expect(p1.ciphertext).not.toBe(p2.ciphertext)
    expect(p1.iv).not.toBe(p2.iv)
  })

  it('throws CryptoError when plaintext is empty', async () => {
    await expect(encryptMessage('', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when plaintext is whitespace only', async () => {
    await expect(encryptMessage('   ', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when plaintext exceeds 10 000 chars', async () => {
    await expect(encryptMessage('x'.repeat(10_001), bob.publicKeyCryptoKey, alice.publicKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when recipientPublicKey is null', async () => {
    await expect(encryptMessage('hi', null, alice.publicKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when senderPublicKey is null', async () => {
    await expect(encryptMessage('hi', bob.publicKeyCryptoKey, null))
      .rejects.toBeInstanceOf(CryptoError)
  })
})

describe('decryptMessage — recipient path (isSentByMe = false)', () => {
  it('decrypts a message encrypted for Bob using Bob\'s private key', async () => {
    const payload = await encryptMessage('Secret for Bob', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    expect(await decryptMessage(payload, bob.privateKeyCryptoKey, false)).toBe('Secret for Bob')
  })

  it('preserves unicode and special characters', async () => {
    const original = '🔒 Héllo Wörld — "quotes" & <tags>'
    const payload = await encryptMessage(original, bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    expect(await decryptMessage(payload, bob.privateKeyCryptoKey, false)).toBe(original)
  })

  it('preserves a long message up to the 10 000 char limit', async () => {
    const original = 'A'.repeat(10_000)
    const payload = await encryptMessage(original, bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    expect(await decryptMessage(payload, bob.privateKeyCryptoKey, false)).toBe(original)
  })
})

describe('decryptMessage — self-read path (isSentByMe = true)', () => {
  it('Alice can decrypt her own sent message using encryptedKeyForSelf', async () => {
    const payload = await encryptMessage('Alice sent this', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    expect(await decryptMessage(payload, alice.privateKeyCryptoKey, true)).toBe('Alice sent this')
  })
})

describe('decryptMessage — error handling', () => {
  it('throws DecryptionError when the wrong private key is used', async () => {
    const payload = await encryptMessage('For Bob only', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    await expect(decryptMessage(payload, alice.privateKeyCryptoKey, false))
      .rejects.toBeInstanceOf(DecryptionError)
  })

  it('throws CryptoError when payload is null', async () => {
    await expect(decryptMessage(null, bob.privateKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when payload is missing fields', async () => {
    await expect(decryptMessage({ ciphertext: 'abc' }, bob.privateKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when a payload field is not valid base64', async () => {
    const payload = await encryptMessage('test', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    await expect(decryptMessage({ ...payload, iv: '!!!not-base64!!!' }, bob.privateKeyCryptoKey))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws CryptoError when privateKey is null', async () => {
    const payload = await encryptMessage('test', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    await expect(decryptMessage(payload, null))
      .rejects.toBeInstanceOf(CryptoError)
  })

  it('throws DecryptionError when ciphertext is tampered', async () => {
    const payload = await encryptMessage('tamper test', bob.publicKeyCryptoKey, alice.publicKeyCryptoKey)
    const tampered = payload.ciphertext.slice(0, -1) + (payload.ciphertext.endsWith('A') ? 'B' : 'A')
    await expect(decryptMessage({ ...payload, ciphertext: tampered }, bob.privateKeyCryptoKey))
      .rejects.toBeInstanceOf(DecryptionError)
  })
})

describe('encrypt → decrypt symmetry across two independent keypairs', () => {
  it('Bob cannot read a message encrypted for Alice', async () => {
    const payload = await encryptMessage('Only for Alice', alice.publicKeyCryptoKey, bob.publicKeyCryptoKey)
    await expect(decryptMessage(payload, bob.privateKeyCryptoKey, false))
      .rejects.toBeInstanceOf(DecryptionError)
  })
})
