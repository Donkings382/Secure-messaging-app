import { describe, it, expect } from 'vitest'
import {
  validateUsername,
  validateDisplayName,
  validatePassword,
  validateMessageText,
  validateLoginForm,
  validateRegisterForm,
  ValidationError,
} from './sanitize.js'

describe('validateUsername', () => {
  it('accepts valid usernames', () => {
    expect(() => validateUsername('alice_92')).not.toThrow()
    expect(() => validateUsername('Bob-99')).not.toThrow()
    expect(() => validateUsername('abc')).not.toThrow()
    expect(() => validateUsername('a'.repeat(32))).not.toThrow()
  })

  it('rejects usernames that are too short', () => {
    expect(() => validateUsername('ab')).toThrow(ValidationError)
  })

  it('rejects usernames that are too long', () => {
    expect(() => validateUsername('a'.repeat(33))).toThrow(ValidationError)
  })

  it('rejects usernames with spaces', () => {
    expect(() => validateUsername('alice bob')).toThrow(ValidationError)
  })

  it('rejects usernames with special characters', () => {
    expect(() => validateUsername('alice@92')).toThrow(ValidationError)
    expect(() => validateUsername('alice.92')).toThrow(ValidationError)
  })

  it('rejects empty string', () => {
    expect(() => validateUsername('')).toThrow(ValidationError)
  })

  it('rejects non-string', () => {
    expect(() => validateUsername(null)).toThrow(ValidationError)
    expect(() => validateUsername(123)).toThrow(ValidationError)
  })
})

describe('validateDisplayName', () => {
  it('accepts valid display names', () => {
    expect(() => validateDisplayName('Alice')).not.toThrow()
    expect(() => validateDisplayName('Bob Smith')).not.toThrow()
    expect(() => validateDisplayName('a'.repeat(64))).not.toThrow()
  })

  it('rejects empty string', () => {
    expect(() => validateDisplayName('')).toThrow(ValidationError)
  })

  it('rejects whitespace-only string', () => {
    expect(() => validateDisplayName('   ')).toThrow(ValidationError)
  })

  it('rejects names longer than 64 characters', () => {
    expect(() => validateDisplayName('a'.repeat(65))).toThrow(ValidationError)
  })
})

describe('validatePassword', () => {
  it('accepts valid passwords', () => {
    expect(() => validatePassword('Passw0rd!')).not.toThrow()
    expect(() => validatePassword('a'.repeat(128))).not.toThrow()
    expect(() => validatePassword('12345678')).not.toThrow()
  })

  it('rejects passwords shorter than 8 characters', () => {
    expect(() => validatePassword('short')).toThrow(ValidationError)
    expect(() => validatePassword('1234567')).toThrow(ValidationError)
  })

  it('rejects passwords longer than 128 characters', () => {
    expect(() => validatePassword('a'.repeat(129))).toThrow(ValidationError)
  })

  it('rejects empty string', () => {
    expect(() => validatePassword('')).toThrow(ValidationError)
  })

  it('rejects non-string', () => {
    expect(() => validatePassword(null)).toThrow(ValidationError)
  })
})

describe('validateMessageText', () => {
  it('accepts valid messages', () => {
    expect(() => validateMessageText('Hello!')).not.toThrow()
    expect(() => validateMessageText('x'.repeat(10_000))).not.toThrow()
  })

  it('rejects empty string', () => {
    expect(() => validateMessageText('')).toThrow(ValidationError)
  })

  it('rejects whitespace-only string', () => {
    expect(() => validateMessageText('   ')).toThrow(ValidationError)
  })

  it('rejects messages over 10 000 characters', () => {
    expect(() => validateMessageText('x'.repeat(10_001))).toThrow(ValidationError)
  })
})

describe('validateLoginForm', () => {
  it('returns null when both fields are valid', () => {
    expect(validateLoginForm({ username: 'alice_92', password: 'Passw0rd!' })).toBeNull()
  })

  it('returns errors object when username is invalid', () => {
    const errors = validateLoginForm({ username: 'ab', password: 'Passw0rd!' })
    expect(errors).not.toBeNull()
    expect(errors.username).toBeDefined()
    expect(errors.password).toBeUndefined()
  })

  it('returns errors object when password is invalid', () => {
    const errors = validateLoginForm({ username: 'alice_92', password: 'short' })
    expect(errors).not.toBeNull()
    expect(errors.password).toBeDefined()
    expect(errors.username).toBeUndefined()
  })

  it('returns errors for both fields when both are invalid', () => {
    const errors = validateLoginForm({ username: 'ab', password: 'x' })
    expect(errors.username).toBeDefined()
    expect(errors.password).toBeDefined()
  })
})

describe('validateRegisterForm', () => {
  it('returns null when all fields are valid', () => {
    expect(validateRegisterForm({
      username: 'alice_92',
      display_name: 'Alice',
      password: 'Passw0rd!',
    })).toBeNull()
  })

  it('returns display_name error when display name is empty', () => {
    const errors = validateRegisterForm({
      username: 'alice_92',
      display_name: '',
      password: 'Passw0rd!',
    })
    expect(errors.display_name).toBeDefined()
  })

  it('returns errors for all three fields when all are invalid', () => {
    const errors = validateRegisterForm({ username: 'ab', display_name: '', password: 'x' })
    expect(errors.username).toBeDefined()
    expect(errors.display_name).toBeDefined()
    expect(errors.password).toBeDefined()
  })
})
