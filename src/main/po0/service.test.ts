import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Po0Settings } from '../../shared/po0'

const mock = vi.hoisted(() => ({
  config: {
    po0: { enable: true, pollSeconds: 5, tokens: [{ token: 'pgnfw_test', name: 'Test' }] }
  } as { po0: Po0Settings },
  listener: undefined as ((config: IAppConfig) => void) | undefined,
  ifaces: {
    en0: [{ address: '192.168.1.2', netmask: '255.255.255.0', mac: 'aa:bb', internal: false }]
  },
  reload: vi.fn(async () => {}),
  send: vi.fn(
    async (
      token: string,
      name: string,
      method: string,
      _poll?: boolean,
      _signal?: AbortSignal
    ) => ({
      token,
      name,
      type: method === 'GET' ? 'notApplied' : 'applied',
      currentIp: '203.0.113.42',
      whitelist: []
    })
  )
}))
vi.mock('node:os', () => ({ networkInterfaces: () => mock.ifaces }))
vi.mock('../config', () => ({
  getAppConfig: async () => mock.config,
  subscribeAppConfig: (listener: (config: IAppConfig) => void) => {
    mock.listener = listener
  }
}))
vi.mock('../core/factory', () => ({ generateProfile: mock.reload }))
vi.mock('../core/manager', () => ({ hasCoreProcess: () => true }))
vi.mock('../core/mihomoApi', () => ({ mihomoHotReloadConfig: mock.reload }))
vi.mock('../utils/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }))
vi.mock('./client', () => ({
  Po0Client: class {
    reset = vi.fn()
    call = mock.send
  }
}))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mock.reload.mockReset().mockImplementation(async () => {})
  mock.send.mockReset().mockImplementation(async (token, name, method) => ({
    token,
    name,
    type: method === 'GET' ? 'notApplied' : 'applied',
    currentIp: '203.0.113.42',
    whitelist: []
  }))
  mock.config = {
    po0: { enable: true, pollSeconds: 5, tokens: [{ token: 'pgnfw_test', name: 'Test' }] }
  }
  mock.ifaces = {
    en0: [{ address: '192.168.1.2', netmask: '255.255.255.0', mac: 'aa:bb', internal: false }]
  }
})

afterEach(async () => {
  const { stopPo0 } = await import('./service')
  stopPo0()
  vi.useRealTimers()
})

describe('po0 service', () => {
  it('applies the route before the first check, and only adds a missing exit', async () => {
    const { startPo0, runPo0 } = await import('./service')
    await startPo0()
    await runPo0('query')
    expect(mock.reload).toHaveBeenCalledOnce()
    expect(mock.send.mock.calls.map((call) => call[2])).toEqual(['GET', 'POST', 'GET'])
  })

  it('skips disabled tokens and whitelists only the selected enabled account', async () => {
    mock.config = {
      po0: {
        enable: true,
        pollSeconds: 5,
        tokens: [
          { token: 'pgnfw_test', name: 'Test', enabled: true },
          { token: 'pgnfw_off', name: 'Off', enabled: false }
        ]
      }
    }
    const { startPo0, runPo0, getPo0State } = await import('./service')
    await startPo0()
    await runPo0('query')
    expect(mock.send.mock.calls.every((call) => call[0] === 'pgnfw_test')).toBe(true)
    mock.send.mockClear()
    await runPo0('whitelist', 'pgnfw_test')
    expect(mock.send.mock.calls.map((call) => [call[0], call[2]])).toEqual([['pgnfw_test', 'POST']])
    expect(getPo0State().results.map((result) => result.token)).toEqual(['pgnfw_test'])
    const nextPoll = getPo0State().nextPollAt
    await expect(runPo0('whitelist', 'pgnfw_off')).rejects.toThrow('not enabled')
    await expect(runPo0('whitelist', 'pgnfw_unknown')).rejects.toThrow('not enabled')
    expect(getPo0State().nextPollAt).toBe(nextPoll)
    expect(mock.send).toHaveBeenCalledOnce()

    mock.listener?.({
      po0: {
        ...mock.config.po0,
        tokens: [
          { token: 'pgnfw_test', name: 'Test', enabled: true },
          { token: 'pgnfw_off', name: 'Off', enabled: true }
        ]
      }
    } as unknown as IAppConfig)
    await runPo0('query')
    expect(
      getPo0State()
        .results.map((result) => result.token)
        .sort()
    ).toEqual(['pgnfw_off', 'pgnfw_test'])
    mock.send.mockClear()
    await runPo0('whitelist', 'pgnfw_off')
    expect(mock.send.mock.calls.map((call) => [call[0], call[2]])).toEqual([['pgnfw_off', 'POST']])
    expect(
      getPo0State()
        .results.map((result) => result.token)
        .sort()
    ).toEqual(['pgnfw_off', 'pgnfw_test'])
  })

  it('stops polling when the last enabled token is switched off', async () => {
    vi.useFakeTimers()
    const { startPo0, runPo0, getPo0State } = await import('./service')
    await startPo0()
    await runPo0('query')
    expect(getPo0State().nextPollAt).toBeDefined()
    const before = mock.send.mock.calls.length
    mock.listener?.({
      po0: {
        enable: true,
        pollSeconds: 5,
        tokens: [{ token: 'pgnfw_test', name: 'Test', enabled: false }]
      }
    } as unknown as IAppConfig)
    await runPo0('query')
    await vi.advanceTimersByTimeAsync(10000)
    expect(mock.send).toHaveBeenCalledTimes(before)
    expect(getPo0State().nextPollAt).toBeUndefined()
    expect(getPo0State().results).toEqual([])
  })

  it('uses only read-only GET requests when the exit is already listed', async () => {
    mock.send.mockImplementation(async (token, name) => ({
      token,
      name,
      type: 'applied',
      currentIp: '203.0.113.42',
      whitelist: []
    }))
    const { startPo0, runPo0 } = await import('./service')
    await startPo0()
    await runPo0('query')
    expect(mock.send.mock.calls.map((call) => call[2])).toEqual(['GET', 'GET'])
  })

  it('exposes the actual next scheduled poll and clears it when disabled', async () => {
    vi.useFakeTimers()
    const { startPo0, runPo0, getPo0State } = await import('./service')
    await startPo0()
    await runPo0('query')
    const scheduledAt = getPo0State().nextPollAt
    expect(scheduledAt).toBe(Date.now() + 5000)
    expect(getPo0State().nextPollDelayMs).toBe(5000)
    const before = mock.send.mock.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(mock.send.mock.calls.length).toBeGreaterThan(before)
    expect(getPo0State().nextPollAt).toBe(Date.now() + 5000)
    mock.listener?.({ po0: { enable: false, pollSeconds: 5, tokens: [] } } as unknown as IAppConfig)
    expect(getPo0State().nextPollAt).toBeUndefined()
  })

  it('reschedules the countdown with the saved interval and failure backoff', async () => {
    vi.useFakeTimers()
    mock.send.mockImplementation(async (token, name) => ({
      token,
      name,
      type: 'error',
      currentIp: '203.0.113.42',
      whitelist: []
    }))
    const { startPo0, runPo0, getPo0State } = await import('./service')
    await startPo0()
    await runPo0('query')
    expect(getPo0State().nextPollDelayMs).toBe(20000)
    mock.listener?.({
      po0: { enable: true, pollSeconds: 15, tokens: mock.config.po0.tokens }
    } as unknown as IAppConfig)
    expect(getPo0State().nextPollDelayMs).toBe(30000)
    expect(getPo0State().nextPollAt).toBe(Date.now() + 30000)
  })

  it('never sends a whitelist request if the direct route cannot be applied', async () => {
    mock.reload.mockRejectedValueOnce(new Error('route failed'))
    mock.reload.mockRejectedValueOnce(new Error('route failed again'))
    mock.reload.mockRejectedValueOnce(new Error('route failed on manual retry'))
    const { startPo0, runPo0 } = await import('./service')
    await startPo0()
    const state = await runPo0('whitelist')
    expect(mock.send).not.toHaveBeenCalled()
    expect(state.results[0].type).toBe('error')
    await runPo0('query')
    expect(mock.reload).toHaveBeenCalledTimes(4)
    expect(mock.send).toHaveBeenCalledOnce()
  })

  it('rechecks immediately and closes the old connection when the network changes', async () => {
    vi.useFakeTimers()
    const { startPo0, runPo0 } = await import('./service')
    await startPo0()
    await runPo0('query')
    const previous = mock.send.mock.calls.length
    mock.ifaces.en0[0].address = '192.168.2.2'
    await vi.advanceTimersByTimeAsync(2000)
    expect(mock.send.mock.calls.length).toBeGreaterThan(previous)
  })

  it('drops an old poll without adding when the token changes mid-flight', async () => {
    let release: (() => void) | undefined
    mock.send.mockImplementationOnce(
      async (token, name) =>
        new Promise((resolve) => {
          release = () =>
            resolve({ token, name, type: 'notApplied', currentIp: '203.0.113.42', whitelist: [] })
        })
    )
    const { startPo0, runPo0 } = await import('./service')
    await startPo0()
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    mock.listener?.({
      po0: { enable: true, pollSeconds: 5, tokens: [{ token: 'pgnfw_new', name: 'New' }] }
    } as unknown as IAppConfig)
    release?.()
    await runPo0('query')
    expect(mock.send.mock.calls.filter((call) => call[0] === 'pgnfw_test')).toHaveLength(1)
    expect(
      mock.send.mock.calls.every((call) => call[0] !== 'pgnfw_test' || call[2] === 'GET')
    ).toBe(true)
  })

  it('does not add or publish a stale result after disabling during a poll', async () => {
    let release: (() => void) | undefined
    mock.send.mockImplementationOnce(
      async (token, name) =>
        new Promise((resolve) => {
          release = () =>
            resolve({ token, name, type: 'notApplied', currentIp: '203.0.113.42', whitelist: [] })
        })
    )
    const { startPo0, runPo0, getPo0State } = await import('./service')
    await startPo0()
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    const signal = mock.send.mock.calls[0][4]
    mock.listener?.({ po0: { enable: false, pollSeconds: 5, tokens: [] } } as unknown as IAppConfig)
    expect(signal?.aborted).toBe(true)
    release?.()
    await runPo0('whitelist')
    expect(mock.send.mock.calls.map((call) => call[2])).toEqual(['GET'])
    expect(getPo0State().results).toEqual([])
  })

  it('changes only a token name without interrupting the current check', async () => {
    const { startPo0, runPo0, getPo0State } = await import('./service')
    await startPo0()
    await runPo0('query')
    const requests = mock.send.mock.calls.length
    mock.listener?.({
      po0: { enable: true, pollSeconds: 5, tokens: [{ token: 'pgnfw_test', name: 'Renamed' }] }
    } as unknown as IAppConfig)
    expect(mock.send).toHaveBeenCalledTimes(requests)
    expect(getPo0State().results[0].name).toBe('Renamed')
  })

  it('stops requesting when disabled, and removes the runtime route', async () => {
    const { startPo0, runPo0 } = await import('./service')
    await startPo0()
    await runPo0('query')
    mock.listener?.({ po0: { enable: false, pollSeconds: 5, tokens: [] } } as unknown as IAppConfig)
    await runPo0('whitelist')
    expect(mock.send).toHaveBeenCalledTimes(3)
    expect(mock.reload).toHaveBeenCalledTimes(2)
  })
})
