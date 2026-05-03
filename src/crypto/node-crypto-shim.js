// Browser shim for node:crypto.
// In the browser, globalThis.crypto is the Web Crypto API.
// This file is only bundled in browser builds; Node tests use the real node:crypto.
export const webcrypto = globalThis.crypto
