import { useState, useEffect, useRef, useCallback } from "react";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { messagesApi } from "../api/messages";
import { validateMessageText } from "../security/sanitize";

// ── Small inline SVG icons ────────────────────────────────────────────────────
const Icon = {
  Send: () => (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  ),
  Search: () => (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  ),
  Lock: () => (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  ),
  Logo: () => (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  Logout: () => (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  ),
  Back: () => (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  ),
  Chat: () => (
    <svg
      width="56"
      height="56"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
};

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatTime(iso) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDateLabel(iso) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function isErrorText(t) {
  return t?.startsWith("[") && t?.endsWith("]");
}

// Insert date-divider markers between messages from different days
function withDateDividers(messages) {
  const result = [];
  let lastDate = null;
  for (const msg of messages) {
    const label = formatDateLabel(msg.created_at);
    if (label !== lastDate) {
      result.push({ type: "divider", label, key: `div-${msg.created_at}` });
      lastDate = label;
    }
    result.push({ type: "message", ...msg });
  }
  return result;
}

// ── Skeleton rows shown while history loads ───────────────────────────────────
function SkeletonMessages() {
  const rows = [
    { mine: false, w: "55%" },
    { mine: true, w: "40%" },
    { mine: false, w: "70%" },
    { mine: true, w: "30%" },
    { mine: false, w: "48%" },
  ];
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: "20px 16px",
      }}
    >
      {rows.map((r, i) => (
        <div
          key={i}
          style={{
            display: "flex",
            justifyContent: r.mine ? "flex-end" : "flex-start",
          }}
        >
          <div
            className="skeleton"
            style={{ height: 38, width: r.w, borderRadius: 12 }}
          />
        </div>
      ))}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Home() {
  const { user, logout, getAccessToken } = useAuth();
  const {
    conversations,
    threads,
    activeId,
    setActiveId,
    sendMessage,
    loadConversations,
  } = useChat();

  const [text, setText] = useState("");
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Mobile: sidebar drawer open/closed
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const searchTimer = useRef(null);

  const activeThread = activeId ? threads[activeId] : null;
  const messages = activeThread?.messages ?? [];
  const items = withDateDividers(messages);

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  // On mobile, opening a thread hides the sidebar
  const openThread = useCallback(
    async (id) => {
      setLoadingHistory(true);
      setSidebarOpen(false);
      await setActiveId(id);
      setLoadingHistory(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    },
    [setActiveId],
  );

  // Debounced user search
  const handleSearch = (e) => {
    const q = e.target.value;
    setSearchQ(q);
    clearTimeout(searchTimer.current);
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const results = await messagesApi.searchUsers(q, getAccessToken());
        setSearchResults(results);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
  };

  const startConversation = (u) => {
    setSearchQ("");
    setSearchResults([]);
    openThread(u.id);
    loadConversations();
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    setSendError("");
    try {
      validateMessageText(trimmed);
    } catch (err) {
      setSendError(err.message);
      return;
    }
    if (!activeId) return;
    setSending(true);
    try {
      await sendMessage(activeId, trimmed);
      setText("");
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  };

  // Allow Shift+Enter for newline, Enter to send
  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  };

  return (
    <div className="chat-shell">
      {/* ── Sidebar ── */}
      <aside className={`sidebar${sidebarOpen ? " open" : ""}`}>
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <Icon.Logo />
            <span>WhisperBox</span>
          </div>
          <div className="sidebar-actions">
            <button
              className="icon-btn"
              onClick={logout}
              title="Log out"
              aria-label="Log out"
            >
              <Icon.Logout />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="search-wrap">
          <div className="search-input-wrap">
            <Icon.Search />
            <input
              className="search-input"
              placeholder="Search users…"
              value={searchQ}
              onChange={handleSearch}
              aria-label="Search users"
            />
          </div>
          {(searchResults.length > 0 || searching) && (
            <div className="search-dropdown">
              {searching && (
                <div
                  style={{
                    padding: "12px 14px",
                    fontSize: 13,
                    color: "var(--text-dim)",
                  }}
                >
                  Searching…
                </div>
              )}
              {searchResults.map((u) => (
                <div
                  key={u.id}
                  className="search-result"
                  onClick={() => startConversation(u)}
                >
                  <div className="avatar avatar-sm">
                    {u.display_name[0].toUpperCase()}
                  </div>
                  <div>
                    <div className="search-result-name">{u.display_name}</div>
                    <div className="search-result-user">@{u.username}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Conversation list */}
        <ul className="conv-list" role="listbox" aria-label="Conversations">
          {conversations.length === 0 && (
            <li
              style={{
                padding: "20px 16px",
                fontSize: 13,
                color: "var(--text-dim)",
                textAlign: "center",
              }}
            >
              No conversations yet.
              <br />
              Search for a user to start.
            </li>
          )}
          {conversations.map((c) => (
            <li
              key={c.user_id}
              className={`conv-item${activeId === c.user_id ? " active" : ""}`}
              onClick={() => openThread(c.user_id)}
              role="option"
              aria-selected={activeId === c.user_id}
            >
              <div className="avatar">{c.display_name[0].toUpperCase()}</div>
              <div className="conv-info">
                <div className="conv-name">{c.display_name}</div>
                <div className="conv-sub">@{c.username}</div>
              </div>
            </li>
          ))}
        </ul>
      </aside>

      {/* ── Main panel ── */}
      <main className="main-panel">
        {activeId ? (
          <>
            {/* Thread header */}
            <header className="thread-header">
              <button
                className="back-btn icon-btn"
                onClick={() => setSidebarOpen(true)}
                aria-label="Back to conversations"
              >
                <Icon.Back />
              </button>
              <div className="avatar avatar-sm">
                {(activeThread?.display_name ?? "?")[0].toUpperCase()}
              </div>
              <div className="thread-header-info">
                <div className="thread-header-name">
                  {activeThread?.display_name || activeId}
                </div>
                <div className="thread-header-sub">
                  <span className="enc-badge">
                    <Icon.Lock /> End-to-end encrypted
                  </span>
                </div>
              </div>
            </header>

            {/* Messages */}
            <div
              className="message-list"
              role="log"
              aria-live="polite"
              aria-label="Messages"
            >
              {loadingHistory ? (
                <SkeletonMessages />
              ) : (
                items.map((item) => {
                  if (item.type === "divider") {
                    return (
                      <div key={item.key} className="date-divider">
                        <span
                          style={{
                            background: "var(--bg)",
                            padding: "0 10px",
                            position: "relative",
                            zIndex: 1,
                          }}
                        >
                          {item.label}
                        </span>
                      </div>
                    );
                  }
                  const mine = item.from_user_id === user.id;
                  const errMsg = isErrorText(item.plaintext);
                  return (
                    <div
                      key={item.id}
                      className={`bubble-row fade-up ${mine ? "mine" : "theirs"}`}
                    >
                      <div
                        className={`bubble ${mine ? "mine" : "theirs"}${errMsg ? " error-msg" : ""}`}
                      >
                        <span style={{ whiteSpace: "pre-wrap" }}>
                          {item.plaintext}
                        </span>
                        <div className="bubble-meta">
                          <span className="bubble-time">
                            {formatTime(item.created_at)}
                          </span>
                          {!errMsg && (
                            <span className="bubble-lock" title="Encrypted">
                              <Icon.Lock />
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {/* Send error */}
            {sendError && (
              <div
                style={{
                  padding: "4px 16px 0",
                  fontSize: 12,
                  color: "var(--error)",
                }}
              >
                {sendError}
              </div>
            )}

            {/* Input row */}
            <form className="input-row" onSubmit={handleSend}>
              <textarea
                ref={inputRef}
                className="msg-input"
                placeholder="Type a message…"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setSendError("");
                }}
                onKeyDown={handleKeyDown}
                disabled={sending}
                rows={1}
                aria-label="Message input"
              />
              <button
                type="submit"
                className="send-btn"
                disabled={sending || !text.trim()}
                aria-label="Send message"
              >
                {sending ? (
                  <span
                    className="spinner"
                    style={{ borderTopColor: "#fff", width: 16, height: 16 }}
                  />
                ) : (
                  <Icon.Send />
                )}
              </button>
            </form>
          </>
        ) : (
          /* Empty state */
          <div className="empty-state">
            <Icon.Chat />
            <h3>Your messages are private</h3>
            <p>
              Select a conversation from the sidebar or search for a user to
              start a secure chat.
            </p>
            {/* On mobile, show a button to open the sidebar */}
            <button
              style={{
                marginTop: 8,
                padding: "10px 20px",
                background: "var(--accent)",
                color: "#fff",
                border: "none",
                borderRadius: 20,
                fontWeight: 600,
                fontSize: 14,
              }}
              onClick={() => setSidebarOpen(true)}
            >
              Open conversations
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
