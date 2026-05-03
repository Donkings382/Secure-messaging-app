# WhisperBox — Secure Messaging App

A browser-based end-to-end encrypted (E2EE) messaging client built on the
[WhisperBox](https://whisperbox.koyeb.app) backend. The server stores and
forwards only opaque encrypted blobs — it never sees plaintext messages or
private keys.

---

## Quick Start

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production bundle → dist/
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Browser (Client)                         │
│                                                                 │
│  ┌──────────────┐   ┌──────────────────┐   ┌────────────────┐  │
│  │  React UI    │   │   AuthContext    │   │  ChatContext   │  │
│  │              │◄──│  (session mgmt)  │   │  (WS + msgs)   │  │
│  │ Login        │   │                  │   │                │  │
│  │ Register     │   │  session closure │   │  pubKeyCache   │  │
│  │ Home (chat)  │   │  accessToken     │   │  threads state │  │
│  └──────┬───────┘   │  refreshToken    │   └───────┬────────┘  │
│         │           │  privateKey      │           │           │
│         │           │  publicKey       │           │           │
│         │           └────────┬─────────┘           │           │
│         │                    │                     │           │
│  ┌──────▼────────────────────▼─────────────────────▼────────┐  │
│  │                     Crypto Layer                          │  │
│  │                                                           │  │
│  │  keys.js          keyStore.js       messaging.js          │  │
│  │  ─────────────    ────────────      ──────────────────    │  │
│  │  RSA-OAEP keygen  IndexedDB         encryptMessage()      │  │
│  │  PBKDF2 derive    (wrapped blobs    decryptMessage()      │  │
│  │  AES-KW wrap      only, no          AES-GCM-256           │  │
│  │  unwrapPrivKey    plaintext)        RSA-OAEP wrap         │  │
│  │                                                           │  │
│  │  security/                                                │  │
│  │  ─────────────────────────────────────────────────────    │  │
│  │  forwardSecrecy.js   replayGuard.js   sanitize.js         │  │
│  │  ECDH P-256 +        seen-ID set      input validation    │  │
│  │  HKDF-SHA-256        TTL eviction     before crypto       │  │
│  └───────────────────────────┬───────────────────────────────┘  │
│                              │                                  │
│  ┌───────────────────────────▼───────────────────────────────┐  │
│  │                      API Layer                            │  │
│  │                                                           │  │
│  │  api/auth.js                  api/messages.js             │  │
│  │  POST /auth/register          GET  /users/{id}/public-key │  │
│  │  POST /auth/login             GET  /users/search          │  │
│  │  POST /auth/refresh           GET  /conversations         │  │
│  │  POST /auth/logout            GET  /conversations/{id}/…  │  │
│  │                               POST /messages              │  │
│  └───────────────────────────┬───────────────────────────────┘  │
└──────────────────────────────┼──────────────────────────────────┘
                               │ HTTPS / WSS only
                               │ (enforced at module load)
┌──────────────────────────────▼──────────────────────────────────┐
│                  WhisperBox Backend (Koyeb)                     │
│                                                                 │
│  REST API  ──  https://whisperbox.koyeb.app                     │
│  WebSocket ──  wss://whisperbox.koyeb.app/ws?token=…            │
│                                                                 │
│  Stores: encrypted blobs, wrapped keys, public keys, tokens     │
│  Never sees: plaintext messages, raw private keys, passwords    │
└─────────────────────────────────────────────────────────────────┘
```

### Source tree

```
src/
├── api/
│   ├── auth.js          POST /auth/* endpoints
│   └── messages.js      GET/POST /users, /conversations, /messages
├── context/
│   ├── AuthContext.jsx  In-memory session, token refresh, key lifecycle
│   └── ChatContext.jsx  WebSocket, send/receive, conversation state
├── crypto/
│   ├── keys.js          RSA-OAEP keygen, PBKDF2 derive, AES-KW wrap/unwrap
│   ├── keyStore.js      IndexedDB persistence (wrapped blobs only)
│   └── messaging.js     AES-GCM encrypt/decrypt, RSA-OAEP key wrap
├── security/
│   ├── forwardSecrecy.js  Ephemeral ECDH P-256 + HKDF session keys
│   ├── replayGuard.js     Seen-message-ID set with TTL eviction
│   └── sanitize.js        Input validation (username, password, message)
└── pages/
    ├── Login.jsx
    ├── Register.jsx
    └── Home.jsx           Chat UI (sidebar, thread, send form)
```

---

## Encryption Flow

### Registration

```
User fills form
      │
      ▼
1. Generate RSA-OAEP 2048-bit keypair          (Web Crypto API)
      │
      ▼
2. Generate random 128-bit PBKDF2 salt         (crypto.getRandomValues)
      │
      ▼
3. Derive AES-KW-256 wrapping key              PBKDF2(password, salt,
   from user's password                        100 000 iterations, SHA-256)
      │
      ▼
4. Wrap (encrypt) RSA private key              AES-KW(wrappingKey, privateKey)
   → wrapped_private_key  (base64)
      │
      ▼
5. Export RSA public key                       SPKI → base64
   → public_key  (base64)
      │
      ▼
6. POST /auth/register  {username, password,
   public_key, wrapped_private_key, pbkdf2_salt}
      │
      ▼
7. Server returns access_token + refresh_token
      │
      ▼
8. Unwrap private key into memory              (already in memory from step 1,
   Import public key as CryptoKey              no second unwrap needed)
      │
      ▼
9. Save {wrapped_private_key, pbkdf2_salt,
   public_key} to IndexedDB                   (no plaintext ever written)
```

### Login

```
User enters credentials
      │
      ▼
1. POST /auth/login  {username, password}
      │
      ▼
2. Server returns access_token, refresh_token,
   user.wrapped_private_key, user.pbkdf2_salt,
   user.public_key
      │
      ▼
3. Re-derive AES-KW wrapping key               PBKDF2(password, pbkdf2_salt)
      │
      ▼
4. Unwrap private key into memory              AES-KW unwrap → CryptoKey
   (never stored in plaintext anywhere)
      │
      ▼
5. Import public key as CryptoKey
      │
      ▼
6. Save blobs to IndexedDB, schedule
   token auto-refresh (fires 30 s before expiry)
```

### Sending a Message

```
User types message, hits Send
      │
      ▼
1. Validate plaintext (non-empty, ≤ 10 000 chars)
      │
      ▼
2. GET /users/{recipientId}/public-key          (cached after first fetch)
   Import as RSA-OAEP CryptoKey
      │
      ▼
3. Generate ephemeral ECDH P-256 keypair        (forward secrecy)
   Derive session key via HKDF-SHA-256
      │
      ▼
4. Generate fresh AES-GCM-256 key + 96-bit IV  (per-message, never reused)
      │
      ▼
5. Encrypt plaintext                            AES-GCM(aesKey, iv, plaintext)
   → ciphertext  (base64)
      │
      ▼
6. Export raw AES key
   Wrap with ephemeral session key              AES-GCM(sessionKey, fsIv, rawAesKey)
      │
      ▼
7. RSA-OAEP wrap session-wrapped AES key
   with recipient's public key                 → encryptedKey  (base64)
   with sender's own public key                → encryptedKeyForSelf  (base64)
      │
      ▼
8. Send via WebSocket (preferred)
   or POST /messages (offline fallback)
   payload: { ciphertext, iv, encryptedKey, encryptedKeyForSelf }
   fs:      { ephemeralPublicKeyB64 }
```

### Receiving a Message

```
WebSocket frame  message.receive  arrives
      │
      ▼
1. Check replay guard — drop if message ID seen before
      │
      ▼
2. Determine direction: isSentByMe = (from_user_id === myId)
      │
      ▼
3. RSA-OAEP decrypt the wrapped AES key
   isSentByMe → use encryptedKeyForSelf
   otherwise  → use encryptedKey
   using in-memory RSA private key
      │
      ▼
4. If forward-secrecy envelope present (msg.fs):
   Derive shared ECDH secret from peer's ephemeral public key
   HKDF → session key
   AES-GCM decrypt session-wrapped AES key
      │
      ▼
5. Import raw AES key as AES-GCM-256 CryptoKey
      │
      ▼
6. AES-GCM decrypt ciphertext with iv
   → plaintext string
      │
      ▼
7. Append to thread state
   Errors surface as labelled placeholders, never crash the handler
```

---

## Key Management

| Key | Algorithm | Where generated | Where stored | Lifetime |
|---|---|---|---|---|
| RSA-OAEP keypair | RSA-OAEP 2048-bit, SHA-256 | Client, on register | Public key → server; private key → memory only | Account lifetime |
| AES-KW wrapping key | AES-KW-256, PBKDF2 | Client, derived from password | Never stored | Duration of register/login call |
| Wrapped private key | AES-KW ciphertext | Client | IndexedDB + server | Account lifetime |
| PBKDF2 salt | 128-bit random | Client | IndexedDB + server | Account lifetime |
| Per-message AES key | AES-GCM-256 | Client, per message | Never stored | Single message |
| Ephemeral ECDH keypair | ECDH P-256 | Client, per conversation session | Private key → memory only; public key sent in `fs` envelope | Session (cleared on logout) |
| HKDF session key | AES-GCM-256 via HKDF-SHA-256 | Client, derived from ECDH | Memory only | Session (cleared on logout) |

### Private key lifecycle in detail

```
Register / Login
      │
      ▼
RSA private key lives as a non-extractable CryptoKey
in the AuthContext session closure
      │
      ├── Never exported to string
      ├── Never written to localStorage or sessionStorage
      ├── Never sent over the network
      └── Cleared from memory on logout
            │
            ▼
      IndexedDB holds only the AES-KW-wrapped blob
      (useless without the user's password)
```

### Token lifecycle

```
Login / Register
      │  access_token (15 min TTL)
      │  refresh_token
      ▼
Both stored in module-level closure (not localStorage)
      │
      ▼
scheduleRefresh() fires 30 s before access_token expiry
      │  POST /auth/refresh
      ▼
New access_token replaces old one in closure
      │
      ▼
Logout: POST /auth/logout revokes refresh_token
        Both tokens nulled in closure
        IndexedDB cleared
        Replay guard cleared
        Session keys cleared
```

---

## Security Trade-offs

### RSA-OAEP 2048 for key transport vs. pure ECDH

**What we do:** Each message's AES key is RSA-OAEP encrypted with the
recipient's long-term public key. The public key is fetched from the server
and cached in memory.

**Why not pure ECDH (like Signal Protocol)?**

| Property | RSA-OAEP (this app) | Signal's X3DH + Double Ratchet |
|---|---|---|
| Key exchange | Static RSA public key from server | Ephemeral + signed prekeys |
| Forward secrecy | Partial (ephemeral ECDH layer added) | Full per-message ratchet |
| Break-in recovery | No | Yes (future messages safe after key compromise) |
| Implementation complexity | Low — Web Crypto native | High — requires prekey bundles, ratchet state |
| Server trust for key distribution | Required | Required (same) |

The RSA approach was chosen because it maps directly to the WhisperBox API's
key model (`public_key` field, `GET /users/{id}/public-key`). A full Signal
Protocol implementation would require server-side prekey bundle storage that
the API does not expose.

The ephemeral ECDH layer in `forwardSecrecy.js` partially closes this gap:
the per-conversation session key is derived from a fresh ECDH keypair and
never persisted, so a future RSA private key compromise cannot decrypt past
messages from sessions that have been cleared.

### PBKDF2 vs. Argon2 / scrypt

**What we do:** PBKDF2-SHA-256 with 100 000 iterations to derive the AES-KW
wrapping key from the user's password.

**Trade-off:** PBKDF2 is GPU-parallelisable. Argon2id (memory-hard) would
resist GPU/ASIC brute-force significantly better. However, Argon2 is not
available in the Web Crypto API — it would require a WASM library, adding
bundle size and a supply-chain dependency. 100 000 PBKDF2 iterations is the
current NIST minimum recommendation and is acceptable for a browser context
where the attacker must first exfiltrate the IndexedDB blob.

### In-memory token storage vs. HttpOnly cookies

**What we do:** Access and refresh tokens are stored in a JavaScript module
closure (not `localStorage`, not `sessionStorage`, not cookies).

**Trade-off:** Tokens are safe from `localStorage`-targeting XSS attacks.
However, any XSS that can execute arbitrary JS in the page context can still
read the closure. HttpOnly cookies would be immune to JS-based exfiltration
but require CORS configuration on the backend and are not available for the
WebSocket connection (which uses a query-string token per the API spec).

### Public key trust

**What we do:** Recipient public keys are fetched from
`GET /users/{id}/public-key` and trusted implicitly.

**Trade-off:** The server is a trusted key directory. A compromised server
could substitute a malicious public key (key substitution attack). A
production system would add out-of-band key verification (safety numbers,
QR code comparison) similar to Signal's "verify safety numbers" feature.
This is not implemented because the WhisperBox API provides no key
fingerprint or signing mechanism.

---

## Known Limitations

### 1. No per-message forward secrecy ratchet
The ephemeral ECDH session key in `forwardSecrecy.js` is derived once per
conversation per session and reused for all messages in that session. This
provides session-level forward secrecy (past sessions are safe after logout)
but not per-message forward secrecy. Signal's Double Ratchet advances the
key after every single message, so even within a session, compromising one
message key does not expose others.

**Impact:** If an attacker captures the in-memory session key during an
active session, they can decrypt all messages sent in that session.

### 2. No break-in recovery (future secrecy)
If the long-term RSA private key is compromised, the attacker can decrypt
any message whose session key has not yet been cleared (i.e., the current
session). Past sessions (cleared on logout) are protected by the ephemeral
ECDH layer.

### 3. Token expiry on tab close
Access and refresh tokens live in the JS closure. Closing the tab or
refreshing the page destroys them. The user must log in again. IndexedDB
retains the wrapped private key blob, so re-login only requires the password
— no re-registration — but there is no "remember me" session persistence.

### 4. No key rotation
The RSA keypair is generated once at registration and never rotated. A
compromised private key requires creating a new account. A production system
would implement key rotation with server-side signed key history.

### 5. Server-trusted key directory
Public keys are fetched from the WhisperBox server without independent
verification. The server could perform a key substitution attack. There is
no out-of-band verification mechanism (safety numbers, key fingerprints).

### 6. Single device only
Key material is tied to one browser's IndexedDB. There is no multi-device
key sync, key export, or account recovery flow. Clearing browser data
permanently loses the wrapped private key (though the server retains the
blob, re-deriving it requires the original password).

### 7. Message size limit
Messages are capped at 10 000 characters client-side. There is no support
for file attachments, images, or binary payloads.

### 8. No offline message queue
The REST fallback (`POST /messages`) handles the case where the WebSocket
is disconnected, but there is no local queue for messages composed while
fully offline. Sending while offline will fail with a network error.

### 9. Replay guard is in-memory only
The `replayGuard.js` seen-ID set is cleared on logout and does not persist
across page refreshes. A replayed message delivered after a page reload
would not be detected. A persistent replay guard would require storing seen
IDs in IndexedDB with TTL management.

---

## API Reference (WhisperBox)

Base URL: `https://whisperbox.koyeb.app`  
Interactive docs: `https://whisperbox.koyeb.app/docs`

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/register` | No | Create account + upload key material |
| POST | `/auth/login` | No | Authenticate, receive tokens + key blobs |
| GET | `/auth/me` | Yes | Current user profile |
| POST | `/auth/refresh` | No | Exchange refresh token for new access token |
| POST | `/auth/logout` | Yes | Revoke refresh token |
| GET | `/users/search?q=` | Yes | Search users by username / display name |
| GET | `/users/{id}/public-key` | Yes | Fetch RSA-OAEP public key for a user |
| GET | `/conversations` | Yes | List conversations (most recent first) |
| GET | `/conversations/{id}/messages` | Yes | Paginated message history (newest first) |
| POST | `/messages` | Yes | Send message (offline fallback) |
| WS | `/ws?token=` | Yes | Real-time messaging |

---

## Technology Stack

| Layer | Choice | Reason |
|---|---|---|
| UI framework | React 18 | Component model suits context-driven crypto state |
| Routing | React Router v6 | Declarative protected routes |
| Crypto | Web Crypto API (native) | No third-party crypto library — smaller attack surface |
| Persistence | IndexedDB | Structured storage without exposing blobs to JS string context |
| Transport | Fetch + WebSocket | Native browser APIs, no library dependency |
| Build | Vite + @vitejs/plugin-react | Fast HMR, clean ESM output |
| Styling | Plain CSS (index.css) | Zero runtime overhead, no CSS-in-JS |
