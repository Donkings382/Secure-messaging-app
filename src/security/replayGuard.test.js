import { describe, it, expect, beforeEach } from 'vitest'
import { isReplay, clearReplayGuard } from './replayGuard.js'

beforeEach(() => {
  clearReplayGuard()
})

describe('isReplay', () => {
  it('returns false for a new message ID and registers it', () => {
    expect(isReplay('msg-001')).toBe(false)
  })

  it('returns true when the same ID is seen a second time', () => {
    isReplay('msg-002')
    expect(isReplay('msg-002')).toBe(true)
  })

  it('returns false for a different ID after a replay is detected', () => {
    isReplay('msg-003')
    isReplay('msg-003') // replay
    expect(isReplay('msg-004')).toBe(false)
  })

  it('returns false for null or non-string IDs (does not register them)', () => {
    expect(isReplay(null)).toBe(false)
    expect(isReplay(undefined)).toBe(false)
    expect(isReplay(123)).toBe(false)
    // Calling again should still return false (not registered)
    expect(isReplay(null)).toBe(false)
  })

  it('treats different IDs as independent', () => {
    expect(isReplay('alpha')).toBe(false)
    expect(isReplay('beta')).toBe(false)
    expect(isReplay('alpha')).toBe(true)  // replay
    expect(isReplay('beta')).toBe(true)   // replay
    expect(isReplay('gamma')).toBe(false) // new
  })
})

describe('clearReplayGuard', () => {
  it('resets the seen set so previously seen IDs are accepted again', () => {
    isReplay('msg-reset')
    expect(isReplay('msg-reset')).toBe(true)

    clearReplayGuard()

    expect(isReplay('msg-reset')).toBe(false) // fresh after clear
  })
})
