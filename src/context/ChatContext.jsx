import { createContext, useContext, useRef, useState, useCallback, useEffect } from 'react'
import { useAuth } from './AuthContext'
import { messagesApi } from '../api/messages'
import { encryptMessage, decryptMessage, DecryptionError, CryptoError } from '../crypto/messaging'
import { importPublicKey } from '../crypto/keys'
import { isReplay, clearReplayGuard } from '../security/replayGuard'
import { wrapWithSessionKey, unwrapWithSessionKey, clearSessionKeys, getSessionKey } from '../security/forwardSecrecy'

const ChatContext = createContext(null)
const WS_BASE = 'wss://whisperbox.koyeb.app/ws'

export function ChatProvider({ children }) {
  const { user, getAccessToken, getPrivateKey, getPublicKey } = useAuth()

  const [conversations, setConversations] = useState([])
  // { [userId]: { messages: [], display_name, username } }
  const [threads, setThreads] = useState({})
  const [activeId, setActiveId] = useState(null)

  const ws = useRef(null)
  // Cache fetched recipient public keys to avoid redundant requests
  const pubKeyCache = useRef({})

  // ── helpers ────────────────────────────────────────────────────────────────

  const appendMessage = useCallback((peerId, msg) => {
    setThreads((prev) => {
      const thread = prev[peerId] ?? { messages: [] }
      // Deduplicate by id
      if (thread.messages.some((m) => m.id === msg.id)) return prev
      return { ...prev, [peerId]: { ...thread, messages: [...thread.messages, msg] } }
    })
  }, [])

  const getRecipientPublicKey = useCallback(async (userId) => {
    if (pubKeyCache.current[userId]) return pubKeyCache.current[userId]
    const { public_key } = await messagesApi.getUserPublicKey(userId, getAccessToken())
    const cryptoKey = await importPublicKey(public_key)
    pubKeyCache.current[userId] = cryptoKey
    return cryptoKey
  }, [getAccessToken])

  // ── decrypt an incoming message object and append it ──────────────────────

  const receiveMessage = useCallback(async (msg) => {
    const myId = user?.id
    const isSentByMe = msg.from_user_id === myId
    const peerId = isSentByMe ? msg.to_user_id : msg.from_user_id

    // Replay attack protection — drop already-seen message IDs
    if (isReplay(msg.id)) return

    try {
      let plaintext
      if (msg.fs) {
        // Forward-secrecy path: unwrap session-key layer first
        const rawAesKey = await unwrapWithSessionKey(
          msg.fs.wrapped, msg.fs.sessionIv, peerId, msg.fs.ephemeralPublicKeyB64
        )
        // Re-use decryptMessage but inject the already-unwrapped AES key
        plaintext = await decryptMessage(
          { ...msg.payload, _rawAesKey: rawAesKey }, getPrivateKey(), isSentByMe
        )
      } else {
        plaintext = await decryptMessage(msg.payload, getPrivateKey(), isSentByMe)
      }
      appendMessage(peerId, { ...msg, plaintext })
    } catch (err) {
      const label =
        err instanceof DecryptionError ? '[decryption failed — wrong key]'
        : err instanceof CryptoError   ? `[crypto error: ${err.message}]`
        :                                '[could not decrypt]'
      appendMessage(peerId, { ...msg, plaintext: label })
    }
  }, [user, getPrivateKey, appendMessage])

  // ── WebSocket ──────────────────────────────────────────────────────────────

  const connectWS = useCallback(() => {
    const token = getAccessToken()
    if (!token || ws.current?.readyState === WebSocket.OPEN) return

    const socket = new WebSocket(`${WS_BASE}?token=${token}`)
    ws.current = socket

    socket.onmessage = (e) => {
      let frame
      try { frame = JSON.parse(e.data) } catch { return }
      if (frame.event === 'message.receive') receiveMessage(frame)
    }

    socket.onclose = () => {
      // Reconnect after 3 s if user is still logged in
      if (getAccessToken()) setTimeout(connectWS, 3000)
    }
  }, [getAccessToken, receiveMessage])

  const disconnectWS = useCallback(() => {
    ws.current?.close()
    ws.current = null
  }, [])

  // ── send ───────────────────────────────────────────────────────────────────

  const sendMessage = useCallback(async (recipientId, plaintext) => {
    const recipientKey = await getRecipientPublicKey(recipientId)

    // Forward secrecy: wrap the AES key with an ephemeral session key before RSA-OAEP
    const { sessionKey, ephemeralPublicKeyB64 } = await getSessionKey(recipientId)

    const payload = await encryptMessage(plaintext, recipientKey, getPublicKey(), sessionKey)
    const useSocket = ws.current?.readyState === WebSocket.OPEN

    if (useSocket) {
      ws.current.send(JSON.stringify({
        event: 'message.send',
        to: recipientId,
        payload,
        fs: { ephemeralPublicKeyB64 },
      }))
      const optimistic = {
        id: `opt-${Date.now()}`,
        from_user_id: user.id,
        to_user_id: recipientId,
        payload,
        plaintext,
        created_at: new Date().toISOString(),
      }
      appendMessage(recipientId, optimistic)
    } else {
      const msg = await messagesApi.sendMessage(recipientId, payload, getAccessToken())
      appendMessage(recipientId, { ...msg, plaintext })
    }
  }, [getRecipientPublicKey, getPublicKey, getAccessToken, user, appendMessage])

  // ── load conversations + history ───────────────────────────────────────────

  const loadConversations = useCallback(async () => {
    const list = await messagesApi.getConversations(getAccessToken())
    setConversations(list)
    setThreads((prev) => {
      const next = { ...prev }
      list.forEach(({ user_id, display_name, username }) => {
        if (!next[user_id]) next[user_id] = { display_name, username, messages: [] }
      })
      return next
    })
  }, [getAccessToken])

  const loadHistory = useCallback(async (peerId) => {
    const msgs = await messagesApi.getMessages(peerId, getAccessToken())
    // msgs are newest-first; reverse so oldest renders at top
    const ordered = [...msgs].reverse()
    await Promise.all(ordered.map((msg) => receiveMessage(msg)))
  }, [getAccessToken, receiveMessage])

  const openThread = useCallback(async (peerId) => {
    setActiveId(peerId)
    if (!threads[peerId]?.messages?.length) await loadHistory(peerId)
  }, [threads, loadHistory])

  // ── lifecycle ──────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!user) {
      disconnectWS()
      clearReplayGuard()
      clearSessionKeys()
      return
    }
    connectWS()
    loadConversations()
    return () => {
      disconnectWS()
      clearReplayGuard()
      clearSessionKeys()
    }
  }, [user]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ChatContext.Provider value={{
      conversations, threads, activeId,
      setActiveId: openThread,
      sendMessage,
      loadConversations,
    }}>
      {children}
    </ChatContext.Provider>
  )
}

export const useChat = () => useContext(ChatContext)
