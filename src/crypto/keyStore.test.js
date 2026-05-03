import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { saveKeys, loadKeys, clearKeys } from './keyStore.js'

// Point the module at a fresh fake IndexedDB for every test
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

const SAMPLE = {
  wrapped_private_key: 'dGVzdC13cmFwcGVkLWtleQ==',
  pbkdf2_salt:         'dGVzdC1zYWx0',
  public_key:          'dGVzdC1wdWJsaWMta2V5',
}

describe('saveKeys / loadKeys', () => {
  it('returns null when nothing has been saved', async () => {
    const result = await loadKeys()
    expect(result).toBeNull()
  })

  it('saves and loads the key record correctly', async () => {
    await saveKeys(SAMPLE)
    const loaded = await loadKeys()

    expect(loaded.wrapped_private_key).toBe(SAMPLE.wrapped_private_key)
    expect(loaded.pbkdf2_salt).toBe(SAMPLE.pbkdf2_salt)
    expect(loaded.public_key).toBe(SAMPLE.public_key)
  })

  it('overwrites an existing record on a second save', async () => {
    await saveKeys(SAMPLE)
    const updated = { ...SAMPLE, public_key: 'bmV3LXB1YmxpYy1rZXk=' }
    await saveKeys(updated)

    const loaded = await loadKeys()
    expect(loaded.public_key).toBe('bmV3LXB1YmxpYy1rZXk=')
  })

  it('does not store any field named privateKey or raw key material', async () => {
    await saveKeys(SAMPLE)
    const loaded = await loadKeys()

    // Only these three fields should be present — no plaintext private key
    const keys = Object.keys(loaded)
    expect(keys).toContain('wrapped_private_key')
    expect(keys).toContain('pbkdf2_salt')
    expect(keys).toContain('public_key')
    expect(keys).not.toContain('privateKey')
    expect(keys).not.toContain('private_key')
    expect(keys).not.toContain('rawKey')
  })
})

describe('clearKeys', () => {
  it('removes the stored record so loadKeys returns null', async () => {
    await saveKeys(SAMPLE)
    await clearKeys()
    const result = await loadKeys()
    expect(result).toBeNull()
  })

  it('does not throw when called on an empty store', async () => {
    await expect(clearKeys()).resolves.not.toThrow()
  })
})
