import { webcrypto } from 'crypto'

// globalThis.crypto is a getter-only property in Vitest worker threads.
// Override it using Object.defineProperty to replace the broken PBKDF2
// implementation on Node 22 + OpenSSL 3.5 (Windows).
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  writable: true,
  configurable: true,
  enumerable: true,
})
