import { describe, expect, it, vi } from 'vitest'
import { Po0Client } from './client'

const token = 'pgnfw_secret'
const status = (whitelist: unknown[] = []): string =>
  JSON.stringify({
    enabled: true,
    currentIp: '203.0.113.42',
    whitelist,
    limit: 4
  })

describe('po0 HTTP client', () => {
  it('recognizes an existing /24 on a read-only poll', async () => {
    const send = vi.fn(async () => ({
      status: 200,
      body: status([{ ip: '203.0.113.0/24', slot: 1 }])
    }))
    const result = await new Po0Client(send).call(token, '', 'GET', true)
    expect(send).toHaveBeenCalledWith('GET', token, 15000, undefined)
    expect(result.type).toBe('applied')
    expect(result.whitelist).toEqual([{ ip: '203.0.113.0/24', slot: 1 }])
  })

  it('reports an exit not on the list and rejects invalid tokens without leaking them in errors', async () => {
    const client = new Po0Client(async () => ({ status: 200, body: status(['198.51.100.1']) }))
    expect((await client.call(token, 'server', 'GET', true)).type).toBe('notApplied')
    const rejected = new Po0Client(async () => ({
      status: 403,
      body: JSON.stringify({ message: `Invalid ${token}` })
    }))
    const result = await rejected.call(token, '', 'POST')
    expect(result.type).toBe('rejected')
    expect(result.message).not.toContain(token)
  })

  it('retries transient failures on add and succeeds without leaking the token', async () => {
    vi.useFakeTimers()
    try {
      const send = vi
        .fn()
        .mockResolvedValueOnce({ status: 503, body: 'Error' })
        .mockResolvedValueOnce({ status: 400, body: 'Error' })
        .mockResolvedValueOnce({ status: 200, body: status(['203.0.113.0/24']) })
      const task = new Po0Client(send).call(token, '', 'POST')
      await vi.advanceTimersByTimeAsync(4500)
      expect((await task).type).toBe('applied')
      expect(send).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops retrying an add when its request is cancelled', async () => {
    const controller = new AbortController()
    const send = vi.fn(async () => {
      controller.abort()
      throw new Error('socket closed')
    })
    const result = await new Po0Client(send).call(token, '', 'POST', false, controller.signal)
    expect(send).toHaveBeenCalledOnce()
    expect(result.type).toBe('error')
  })

  it('does not retry a read-only poll on a transient server failure', async () => {
    const send = vi.fn(async () => ({ status: 503, body: 'Error' }))
    const result = await new Po0Client(send).call(token, '', 'GET', true)
    expect(send).toHaveBeenCalledOnce()
    expect(result.type).toBe('error')
  })

  it('keeps another token request alive when one token loses its connection', async () => {
    let finishSecond!: (value: { status: number; body: string }) => void
    const second = new Promise<{ status: number; body: string }>((resolve) => {
      finishSecond = resolve
    })
    const client = new Po0Client(async (_method, currentToken) => {
      if (currentToken === token) throw new Error('socket hang up')
      return second
    })
    const reset = vi.spyOn(client, 'reset')
    const failed = client.call(token, '', 'GET', true)
    const successful = client.call('pgnfw_second', '', 'GET', true)
    expect((await failed).type).toBe('error')
    expect(reset).not.toHaveBeenCalled()
    finishSecond({ status: 200, body: status(['203.0.113.0/24']) })
    expect((await successful).type).toBe('applied')
  })
})
