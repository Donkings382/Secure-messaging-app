import { createContext, useContext, useRef, useState, useCallback, useEffect } from 'react'
import { authApi } from '../api/auth'
import { generateKeyMaterial, unwrapPrivateKey, importPublicKey } from '../crypto/keys'
import { saveKeys, loadKeys, clearKeys } from '../crypto/keyStore'

const AuthContext = createContext(null)

// Tokens and CryptoKeys live only in this module's closure — never in localStorage
const session = { accessToken: null, refreshToken: null, privateKey: null, publicKey: null }

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const refreshTimer = useRef(null)

  const scheduleRefresh = useCallback((expiresIn) => {
    clearTimeout(refreshTimer.current)
    // Refresh 30 s before expiry
    refreshTimer.current = setTimeout(async () => {
      try {
        const data = await authApi.refresh(session.refreshToken)
        session.accessToken = data.access_token
        scheduleRefresh(data.expires_in)
      } catch {
        setUser(null)
        session.accessToken = null
        session.refreshToken = null
      }
    }, (expiresIn - 30) * 1000)
  }, [])

  const handleAuthResponse = useCallback(async (data, password, precomputedPrivateKey = null) => {
    session.accessToken = data.access_token
    session.refreshToken = data.refresh_token
    // Unwrap private key — or use the one already computed during register
    session.privateKey = precomputedPrivateKey ?? await unwrapPrivateKey(
      data.user.wrapped_private_key,
      data.user.pbkdf2_salt,
      password
    )
    session.publicKey = await importPublicKey(data.user.public_key)
    // Persist wrapped blobs to IndexedDB (no plaintext ever written)
    await saveKeys({
      wrapped_private_key: data.user.wrapped_private_key,
      pbkdf2_salt: data.user.pbkdf2_salt,
      public_key: data.user.public_key,
    })
    setUser(data.user)
    scheduleRefresh(data.expires_in)
  }, [scheduleRefresh])

  const register = useCallback(async ({ username, display_name, password }) => {
    const keyMaterial = await generateKeyMaterial(password)
    const data = await authApi.register({
      username, display_name, password,
      public_key: keyMaterial.public_key,
      wrapped_private_key: keyMaterial.wrapped_private_key,
      pbkdf2_salt: keyMaterial.pbkdf2_salt,
    })
    // Pass the already-generated private CryptoKey so we don't unwrap twice
    await handleAuthResponse(data, password, keyMaterial.privateKeyCryptoKey)
  }, [handleAuthResponse])

  const login = useCallback(async (username, password) => {
    const data = await authApi.login(username, password)
    await handleAuthResponse(data, password)
  }, [handleAuthResponse])

  const logout = useCallback(async () => {
    try {
      await authApi.logout(session.accessToken, session.refreshToken)
    } finally {
      clearTimeout(refreshTimer.current)
      session.accessToken = null
      session.refreshToken = null
      session.privateKey = null
      session.publicKey = null
      await clearKeys()
      setUser(null)
    }
  }, [])

  const getAccessToken = useCallback(() => session.accessToken, [])
  const getPrivateKey = useCallback(() => session.privateKey, [])
  const getPublicKey = useCallback(() => session.publicKey, [])

  // On mount: if IndexedDB has key blobs, surface them so the app knows
  // a stored identity exists (user still needs to log in to unwrap into memory)
  const [storedIdentity, setStoredIdentity] = useState(null)
  useEffect(() => {
    loadKeys().then((record) => {
      if (record) setStoredIdentity({ public_key: record.public_key })
    }).catch(() => {})
  }, [])

  useEffect(() => () => clearTimeout(refreshTimer.current), [])

  return (
    <AuthContext.Provider value={{ user, register, login, logout, getAccessToken, getPrivateKey, getPublicKey, storedIdentity }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
