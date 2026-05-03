// All rules mirror the WhisperBox API constraints from the guide.

export class ValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ValidationError'
  }
}

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/

export function validateUsername(v) {
  if (!v || typeof v !== 'string') throw new ValidationError('Username is required')
  if (!USERNAME_RE.test(v.trim()))
    throw new ValidationError('Username must be 3–32 chars: letters, digits, _ or -')
}

export function validateDisplayName(v) {
  if (!v || typeof v !== 'string' || !v.trim())
    throw new ValidationError('Display name is required')
  if (v.trim().length > 64)
    throw new ValidationError('Display name must be 64 characters or fewer')
}

export function validatePassword(v) {
  if (!v || typeof v !== 'string') throw new ValidationError('Password is required')
  if (v.length < 8)   throw new ValidationError('Password must be at least 8 characters')
  if (v.length > 128) throw new ValidationError('Password must be 128 characters or fewer')
}

export function validateMessageText(v) {
  if (!v || typeof v !== 'string' || !v.trim())
    throw new ValidationError('Message cannot be empty')
  if (v.length > 10_000)
    throw new ValidationError('Message exceeds 10 000 character limit')
}

// Returns { field: errorString } or null when all valid
export function validateLoginForm({ username, password }) {
  const errors = {}
  try { validateUsername(username) }  catch (e) { errors.username = e.message }
  try { validatePassword(password) }  catch (e) { errors.password = e.message }
  return Object.keys(errors).length ? errors : null
}

export function validateRegisterForm({ username, display_name, password }) {
  const errors = {}
  try { validateUsername(username) }       catch (e) { errors.username = e.message }
  try { validateDisplayName(display_name) } catch (e) { errors.display_name = e.message }
  try { validatePassword(password) }       catch (e) { errors.password = e.message }
  return Object.keys(errors).length ? errors : null
}
