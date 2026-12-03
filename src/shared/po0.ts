export const PO0_API_HOST = '124.221.69.228'
export const PO0_DIRECT_CIDR = `${PO0_API_HOST}/32`
export const PO0_DIRECT_RULE = `IP-CIDR,${PO0_DIRECT_CIDR},DIRECT,no-resolve`

export interface Po0TokenEntry {
  token: string
  name: string
  // Old configs without this field remain enabled.
  enabled?: boolean
}

export interface Po0Settings {
  enable: boolean
  pollSeconds: number
  tokens: Po0TokenEntry[]
}

export const DEFAULT_PO0_SETTINGS: Po0Settings = {
  enable: false,
  pollSeconds: 5,
  tokens: []
}

export type Po0ResultType = 'applied' | 'notApplied' | 'disabled' | 'rejected' | 'error'

export interface Po0WhitelistEntry {
  ip: string
  slot?: number
}

export interface Po0TokenResult {
  token: string
  name: string
  type: Po0ResultType
  currentIp?: string
  message?: string
  whitelist: Po0WhitelistEntry[]
  limit?: number
}

export interface Po0State {
  running: boolean
  lastRunAt?: number
  lastRunKind?: 'poll' | 'query' | 'whitelist'
  // Scheduler timestamps are measured by the main process, including retry backoff.
  nextPollAt?: number
  nextPollDelayMs?: number
  results: Po0TokenResult[]
}

export function po0TokenLabel(value: string): string {
  return `${value.slice(0, Math.min(12, value.length - 1))}…`
}

export function isPo0Token(value: string): boolean {
  return /^pgnfw_[^\s,|;、@]+$/.test(value)
}

export function normalizePo0Settings(input: Partial<Po0Settings> | undefined): Po0Settings {
  const seen = new Set<string>()
  const tokens: Po0TokenEntry[] = []
  for (const entry of Array.isArray(input?.tokens) ? input.tokens : []) {
    if (!entry || !isPo0Token(entry.token) || seen.has(entry.token)) continue
    seen.add(entry.token)
    tokens.push({
      token: entry.token,
      name: typeof entry.name === 'string' ? entry.name : '',
      enabled: entry.enabled !== false
    })
  }
  const interval = input?.pollSeconds
  return {
    enable: input?.enable === true,
    pollSeconds:
      typeof interval === 'number' && Number.isInteger(interval)
        ? Math.max(1, Math.min(3600, interval))
        : 5,
    tokens
  }
}

export function samePo0C24(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  const left = a.replace(/\/24$/, '').split('.')
  const right = b.replace(/\/24$/, '').split('.')
  if (
    left.length !== 4 ||
    right.length !== 4 ||
    ![...left, ...right].every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  )
    return false
  if (a === b) return true
  if (!a.endsWith('/24') && !b.endsWith('/24')) return false
  return left[0] === right[0] && left[1] === right[1] && left[2] === right[2]
}
