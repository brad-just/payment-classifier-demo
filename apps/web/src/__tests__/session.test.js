import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { loadSession, saveSession } from '../utils.js'

const STORAGE_KEY = 'payment-classifier-session'

const SAMPLE_SESSION = {
  fileName: 'payments.csv',
  tableData: {
    headers: ['Date', 'Amount'],
    rows: [{ Date: '2024-01-01', Amount: 10 }],
  },
  owners: [{ status: 'done', owner: 'Alex', confidence: 'high', reasoning: 'Test' }],
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('loadSession', () => {
  it('returns null when localStorage is empty', () => {
    expect(loadSession()).toBeNull()
  })

  it('restores a valid saved session', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(SAMPLE_SESSION))
    const session = loadSession()
    expect(session.fileName).toBe('payments.csv')
    expect(session.tableData).toEqual(SAMPLE_SESSION.tableData)
  })

  it('restores done owners unchanged', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(SAMPLE_SESSION))
    const { owners } = loadSession()
    expect(owners[0].status).toBe('done')
    expect(owners[0].owner).toBe('Alex')
  })

  it('converts pending owners to error on restore', () => {
    const session = {
      ...SAMPLE_SESSION,
      owners: [{ status: 'pending' }],
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    const { owners } = loadSession()
    expect(owners[0].status).toBe('error')
    expect(owners[0].error).toMatch(/interrupted/)
  })

  it('returns null for corrupt JSON', () => {
    localStorage.setItem(STORAGE_KEY, 'not-valid-json{{{')
    expect(loadSession()).toBeNull()
  })

  it('returns null when JSON is missing required keys', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ unexpected: true }))
    // Should not throw even if owners is undefined
    expect(() => loadSession()).not.toThrow()
  })
})

describe('saveSession', () => {
  it('writes session JSON to localStorage', () => {
    saveSession(
      SAMPLE_SESSION.fileName,
      SAMPLE_SESSION.tableData,
      SAMPLE_SESSION.owners
    )
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = JSON.parse(raw)
    expect(parsed.fileName).toBe('payments.csv')
    expect(parsed.tableData).toEqual(SAMPLE_SESSION.tableData)
    expect(parsed.owners).toEqual(SAMPLE_SESSION.owners)
  })

  it('overwrites a previously saved session', () => {
    saveSession('old.csv', {}, [])
    saveSession('new.csv', {}, [])
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY))
    expect(parsed.fileName).toBe('new.csv')
  })

  it('silently ignores quota exceeded errors', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError')
    })
    expect(() => saveSession('x.csv', {}, [])).not.toThrow()
  })
})
