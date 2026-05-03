const DB_NAME = 'whisperbox'
const STORE = 'keystore'
const RECORD_ID = 'local_keys'

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function saveKeys({ wrapped_private_key, pbkdf2_salt, public_key }) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put({ wrapped_private_key, pbkdf2_salt, public_key }, RECORD_ID)
    tx.oncomplete = resolve
    tx.onerror = () => reject(tx.error)
  })
}

export async function loadKeys() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(RECORD_ID)
    req.onsuccess = () => resolve(req.result ?? null)
    req.onerror = () => reject(req.error)
  })
}

export async function clearKeys() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(RECORD_ID)
    tx.oncomplete = resolve
    tx.onerror = () => reject(tx.error)
  })
}
