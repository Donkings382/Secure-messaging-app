import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // In browser builds, node:crypto doesn't exist.
      // keys.js guards with `typeof process !== 'undefined'` so this branch
      // is never reached, but Vite still tries to bundle the import.
      // Redirect to an empty shim so the build succeeds.
      'node:crypto': '/src/crypto/node-crypto-shim.js',
    },
  },
})
