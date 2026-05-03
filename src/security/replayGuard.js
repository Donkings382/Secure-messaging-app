// Replay attack protection — tracks seen message IDs in memory.
//
// A replayed `message.receive` WebSocket frame carrying a previously processed
// message ID is rejected before any decryption is attempted.
//
// TTL eviction (default 24 h) prevents unbounded memory growth in long sessions.

const TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

// { id -> expiresAt (ms) }
const seen = new Map()

function evict() {
  const now = Date.now()
  for (const [id, expiresAt] of seen) {
    if (now > expiresAt) seen.delete(id)
  }
}

/**
 * Returns true if this message ID has been seen before (replay detected).
 * Registers the ID on first call.
 */
export function isReplay(messageId) {
  evict()
  if (!messageId || typeof messageId !== 'string') return false
  if (seen.has(messageId)) return true
  seen.set(messageId, Date.now() + TTL_MS)
  return false
}

export function clearReplayGuard() {
  seen.clear()
}
