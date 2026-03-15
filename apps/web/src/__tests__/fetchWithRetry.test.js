import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchWithRetry } from '../utils.js'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fetchWithRetry', () => {
  it('returns the response on first success', async () => {
    const mockResponse = { ok: true, json: async () => ({ status: 'ok' }) }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse))

    const result = await fetchWithRetry('/api/test', {})
    expect(result).toBe(mockResponse)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('retries on server error and succeeds on second attempt', async () => {
    const failResponse = { ok: false, status: 500 }
    const okResponse = { ok: true }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(failResponse).mockResolvedValueOnce(okResponse)
    )

    const promise = fetchWithRetry('/api/test', {}, 2)
    await vi.runAllTimersAsync()
    const result = await promise

    expect(result).toBe(okResponse)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('throws after exhausting all retries', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }))

    const promise = fetchWithRetry('/api/test', {}, 2)
    promise.catch(() => {}) // prevent unhandled rejection before assertion attaches
    await vi.runAllTimersAsync()

    await expect(promise).rejects.toThrow('Server error: 503')
    expect(fetch).toHaveBeenCalledTimes(3) // 1 initial + 2 retries
  })

  it('does not retry on AbortError and re-throws immediately', async () => {
    const abortError = new DOMException('Aborted', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError))

    await expect(fetchWithRetry('/api/test', {}, 2)).rejects.toThrow('Aborted')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses exponential backoff delay between retries', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

    const promise = fetchWithRetry('/api/test', {}, 2)
    promise.catch(() => {})
    await vi.runAllTimersAsync()
    await promise.catch(() => {})

    // Delays: 500ms after attempt 0, 1000ms after attempt 1
    const delays = setTimeoutSpy.mock.calls.map((c) => c[1])
    expect(delays).toContain(500)
    expect(delays).toContain(1000)
  })

  it('defaults to 2 retries (3 total attempts)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))

    const promise = fetchWithRetry('/api/test', {})
    promise.catch(() => {})
    await vi.runAllTimersAsync()
    await promise.catch(() => {})

    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
