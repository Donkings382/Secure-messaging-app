const BASE = 'https://whisperbox.koyeb.app'

// Fail loudly at module load time if BASE is ever misconfigured to HTTP
if (!BASE.startsWith('https://')) throw new Error(`[messages] Insecure base URL: ${BASE}`)

async function request(path, token, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
    ...options,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`)
  return data
}

export const messagesApi = {
  getUserPublicKey: (userId, token) =>
    request(`/users/${userId}/public-key`, token),

  searchUsers: (q, token) =>
    request(`/users/search?q=${encodeURIComponent(q)}`, token),

  getConversations: (token) =>
    request('/conversations', token),

  getMessages: (userId, token, before) =>
    request(
      `/conversations/${userId}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`,
      token
    ),

  sendMessage: (to, payload, token) =>
    request('/messages', token, {
      method: 'POST',
      body: JSON.stringify({ to, payload }),
    }),
}
