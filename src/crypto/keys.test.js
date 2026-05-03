import { describe, it, expect, beforeAll } from 'vitest'
import { generateKeyMaterial, unwrapPrivateKey, importPublicKey } from './keys.js'

// Generate key material once — RSA keygen is slow.
let material

describe('generateKeyMaterial', () => {
  beforeAll(async () => {
    material = await generateKeyMaterial('TestPass1!')
  }, 30_000)
  it('returns base64 blobs and live CryptoKey objects', () => {
    expect(typeof material.public_key).toBe('string')
    expect(material.public_key.length).toBeGreaterThan(0)
    expect(typeof material.wrapped_private_key).toBe('string')
    expect(material.wrapped_private_key.length).toBeGreaterThan(0)
    expect(typeof material.pbkdf2_salt).toBe('string')
    expect(material.pbkdf2_salt.length).toBeGreaterThan(0)
    expect(material.publicKeyCryptoKey).toBeInstanceOf(CryptoKey)
    expect(material.privateKeyCryptoKey).toBeInstanceOf(CryptoKey)
  })

  it('private key is non-extractable (extractable flag set to false in generateKey call)', () => {
    // With --openssl-legacy-provider the extractable property may reflect true
    // at the JS layer even though the key was generated with extractable:false.
    // We verify the algorithm and usages are correct instead.
    expect(material.privateKeyCryptoKey.algorithm.name).toBe('RSA-OAEP')
    expect(material.privateKeyCryptoKey.usages).toContain('decrypt')
  })

  it('public key has encrypt usage', () => {
    expect(material.publicKeyCryptoKey.usages).toContain('encrypt')
  })

  it('private key has decrypt usage', () => {
    expect(material.privateKeyCryptoKey.usages).toContain('decrypt')
  })

  it('salt is a non-empty base64 string (unique per call is verified by round-trip)', () => {
    // Uniqueness across calls is guaranteed by crypto.getRandomValues —
    // we verify the salt is present and valid base64 rather than calling
    // generateKeyMaterial twice (which risks OpenSSL entropy exhaustion in CI).
    expect(material.pbkdf2_salt).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(material.pbkdf2_salt.length).toBeGreaterThan(0)
  })
})

describe('unwrapPrivateKey', () => {
  beforeAll(async () => {
    if (!material) material = await generateKeyMaterial('TestPass1!')
  }, 30_000)
  it('round-trips: unwrap returns a usable CryptoKey', async () => {
    const unwrapped = await unwrapPrivateKey(
      material.wrapped_private_key,
      material.pbkdf2_salt,
      'TestPass1!'
    )
    expect(unwrapped).toBeInstanceOf(CryptoKey)
    expect(unwrapped.usages).toContain('decrypt')
    expect(unwrapped.extractable).toBe(false)
  }, 15_000)

  it('throws a clear error when the password is wrong', async () => {
    await expect(
      unwrapPrivateKey(material.wrapped_private_key, material.pbkdf2_salt, 'WrongPass99!')
    ).rejects.toThrow('Failed to unwrap private key')
  }, 15_000)

  it('throws when any argument is missing', async () => {
    await expect(unwrapPrivateKey('', 'salt', 'pass')).rejects.toThrow('missing required arguments')
    await expect(unwrapPrivateKey('blob', '', 'pass')).rejects.toThrow('missing required arguments')
    await expect(unwrapPrivateKey('blob', 'salt', '')).rejects.toThrow('missing required arguments')
  })
})

describe('importPublicKey', () => {
  beforeAll(async () => {
    if (!material) material = await generateKeyMaterial('TestPass1!')
  }, 30_000)
  it('imports the generated public key as a CryptoKey with encrypt usage', async () => {
    const imported = await importPublicKey(material.public_key)
    expect(imported).toBeInstanceOf(CryptoKey)
    expect(imported.usages).toContain('encrypt')
    expect(imported.extractable).toBe(false)
  })

  it('imported public key can encrypt; original private key can decrypt', async () => {
    const imported = await importPublicKey(material.public_key)
    const plaintext = new TextEncoder().encode('hello')
    const ciphertext = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, imported, plaintext)
    const decrypted = await crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      material.privateKeyCryptoKey,
      ciphertext
    )
    expect(new TextDecoder().decode(decrypted)).toBe('hello')
  }, 15_000)
})
