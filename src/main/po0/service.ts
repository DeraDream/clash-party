import { networkInterfaces } from 'node:os'
import { getAppConfig, subscribeAppConfig } from '../config'
import { generateProfile } from '../core/factory'
import { hasCoreProcess } from '../core/manager'
import { mihomoHotReloadConfig } from '../core/mihomoApi'
import { createLogger } from '../utils/logger'
import {
  normalizePo0Settings,
  po0TokenLabel,
  type Po0Settings,
  type Po0State,
  type Po0TokenResult
} from '../../shared/po0'
import { Po0Client } from './client'

const log = createLogger('Po0Firewall')
const client = new Po0Client()
let settings: Po0Settings = normalizePo0Settings(undefined)
let state: Po0State = { running: false, results: [] }
let started = false
let timer: ReturnType<typeof setTimeout> | undefined
let networkMonitor: ReturnType<typeof setInterval> | undefined
let lastNetwork = ''
let cancelRequests: AbortController | undefined
let unsubscribe: (() => void) | undefined
let routing: Promise<void> = Promise.resolve()
let routingFailed = false
let operation: Promise<void> = Promise.resolve()
let failures = 0
let generation = 0
const signatures = new Map<string, string>()

function enabledTokens(): Po0Settings['tokens'] {
  return settings.tokens.filter((entry) => entry.enabled !== false)
}

function publishResults(
  results: Po0TokenResult[],
  kind: Po0State['lastRunKind'],
  target?: string
): void {
  const current = target
    ? [
        ...state.results.filter(
          (result) =>
            result.token !== target && enabledTokens().some((entry) => entry.token === result.token)
        ),
        ...results
      ]
    : results
  state = { running: false, lastRunAt: Date.now(), lastRunKind: kind, results: current }
}

function cancelScheduledPoll(): void {
  clearTimeout(timer)
  timer = undefined
  if (state.nextPollAt !== undefined || state.nextPollDelayMs !== undefined) {
    state = { ...state, nextPollAt: undefined, nextPollDelayMs: undefined }
  }
}

function schedule(): void {
  cancelScheduledPoll()
  if (!started || !settings.enable || enabledTokens().length === 0) return
  const interval = settings.pollSeconds * 1000
  const delay = failures
    ? Math.min(Math.max(interval, 30000), interval * 2 ** Math.min(failures, 5))
    : interval
  state = { ...state, nextPollAt: Date.now() + delay, nextPollDelayMs: delay }
  timer = setTimeout(() => {
    cancelScheduledPoll()
    void run('poll')
  }, delay)
}

async function applyRouting(): Promise<void> {
  // The generated profile is separate from the user's subscriptions and overrides.
  try {
    if (hasCoreProcess()) await mihomoHotReloadConfig()
    else await generateProfile()
    routingFailed = false
  } catch (error) {
    routingFailed = true
    throw error
  }
}

function networkSignature(): string {
  const interfaces = networkInterfaces()
  return JSON.stringify(
    Object.entries(interfaces)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, addresses]) => [
        name,
        addresses
          ?.filter((address) => !address.internal)
          .map(({ address, netmask, mac }) => [address, netmask, mac])
          .sort((a, b) => a[0].localeCompare(b[0]))
      ])
  )
}

function syncNetworkMonitor(): void {
  if (!started || !settings.enable || enabledTokens().length === 0) {
    clearInterval(networkMonitor)
    networkMonitor = undefined
    return
  }
  if (networkMonitor) return
  lastNetwork = networkSignature()
  networkMonitor = setInterval(() => {
    const current = networkSignature()
    if (current !== lastNetwork) {
      lastNetwork = current
      po0NetworkChanged()
    }
  }, 2000)
  networkMonitor.unref()
}

function onSettings(config: IAppConfig): void {
  const next = normalizePo0Settings(config.po0)
  if (!started) {
    settings = next
    return
  }
  const previous = settings
  if (JSON.stringify(previous) === JSON.stringify(next)) return
  settings = next
  syncNetworkMonitor()
  const tokensChanged =
    JSON.stringify(previous.tokens.map(({ token, enabled }) => [token, enabled !== false])) !==
    JSON.stringify(next.tokens.map(({ token, enabled }) => [token, enabled !== false]))
  if (previous.enable === next.enable && !tokensChanged) {
    state = {
      ...state,
      results: state.results.map((result) => ({
        ...result,
        name: next.tokens.find((entry) => entry.token === result.token)?.name ?? result.name
      }))
    }
    if (previous.pollSeconds !== next.pollSeconds && !cancelRequests) schedule()
    return
  }
  generation++
  cancelScheduledPoll()
  cancelRequests?.abort()
  client.reset()
  failures = 0
  const routeChanged = previous.enable !== next.enable
  if (routeChanged) {
    routing = routing.catch(() => {}).then(applyRouting)
    void routing.catch((error) => log.warn('Failed to update po0 routing', error))
  }
  if (!next.enable || enabledTokens().length === 0) {
    state = { running: false, results: [] }
  } else if (routeChanged || tokensChanged) {
    state = {
      ...state,
      results: state.results.filter((result) =>
        enabledTokens().some((entry) => entry.token === result.token)
      )
    }
    void run('poll')
  }
}

export async function startPo0(): Promise<void> {
  if (started) return
  settings = normalizePo0Settings((await getAppConfig()).po0)
  started = true
  unsubscribe = subscribeAppConfig(onSettings)
  syncNetworkMonitor()
  if (settings.enable) {
    routing = applyRouting()
    void routing.catch((error) => log.warn('Failed to initialize po0 routing', error))
    void run('poll')
  }
}

export function getPo0State(): Po0State {
  return state
}

export function po0NetworkChanged(): void {
  if (!started || !settings.enable) return
  cancelRequests?.abort()
  client.reset()
  generation++
  failures = 0
  cancelScheduledPoll()
  void run('poll')
}

export function stopPo0(): void {
  started = false
  generation++
  cancelRequests?.abort()
  cancelScheduledPoll()
  clearInterval(networkMonitor)
  networkMonitor = undefined
  unsubscribe?.()
  unsubscribe = undefined
  client.reset()
}

export function runPo0(kind: 'query' | 'whitelist', targetToken?: string): Promise<Po0State> {
  return run(kind, targetToken).then(() => state)
}

function run(kind: 'poll' | 'query' | 'whitelist', targetToken?: string): Promise<void> {
  // Serializes requests so a manual action cannot race an automatic check.
  const task = operation
    .catch(() => {})
    .then(async () => {
      const version = generation
      const tokens = targetToken
        ? enabledTokens().filter((entry) => entry.token === targetToken)
        : enabledTokens()
      if (targetToken && (kind !== 'whitelist' || tokens.length === 0)) {
        throw new Error('Selected po0 token is not enabled')
      }
      if (!started || !settings.enable || tokens.length === 0) return
      cancelScheduledPoll()
      try {
        if (routingFailed) routing = applyRouting()
        await routing
      } catch (error) {
        if (version !== generation || !settings.enable) return
        log.warn('Could not apply po0 direct route; skipping whitelist', error)
        publishResults(
          tokens.map(({ token, name }) => ({
            token,
            name,
            type: 'error',
            whitelist: [],
            message: 'Direct route could not be applied'
          })),
          kind,
          targetToken
        )
        failures++
        schedule()
        return
      }
      if (version !== generation || !settings.enable) return
      if (kind !== 'poll') state = { ...state, running: true }
      const controller = new AbortController()
      cancelRequests = controller
      const added = new Set<string>()
      let results: Po0TokenResult[]
      try {
        results = await Promise.all(
          tokens.map(async ({ token, name }): Promise<Po0TokenResult> => {
            if (kind === 'whitelist')
              return client.call(token, name, 'POST', false, controller.signal)
            const result = await client.call(token, name, 'GET', kind === 'poll', controller.signal)
            if (
              kind !== 'poll' ||
              result.type !== 'notApplied' ||
              generation !== version ||
              controller.signal.aborted
            )
              return result
            added.add(token)
            return client.call(token, name, 'POST', false, controller.signal)
          })
        )
      } catch (error) {
        if (version !== generation || !settings.enable) return
        log.warn('Unexpected po0 request error', error)
        publishResults(
          tokens.map(({ token, name }) => ({
            token,
            name,
            type: 'error',
            whitelist: [],
            message: 'Request failed'
          })),
          kind,
          targetToken
        )
        failures++
        schedule()
        return
      } finally {
        if (cancelRequests === controller) cancelRequests = undefined
      }
      if (version !== generation || !settings.enable || controller.signal.aborted) return
      results = results.map((result) => ({
        ...result,
        name: settings.tokens.find((entry) => entry.token === result.token)?.name ?? result.name
      }))
      publishResults(results, kind, targetToken)
      failures = results.some((result) => result.type === 'error') ? failures + 1 : 0
      for (const result of results) {
        const signature = `${result.type}:${result.currentIp}`
        if (
          kind !== 'poll' ||
          added.has(result.token) ||
          signatures.get(result.token) !== signature
        ) {
          log.info(
            `po0 ${added.has(result.token) ? 'whitelist' : kind} ${po0TokenLabel(result.token)} ${result.type} ${result.currentIp ?? ''}`
          )
        }
        signatures.set(result.token, signature)
      }
      schedule()
    })
  operation = task
  return task
}
