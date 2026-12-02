import https from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'
import {
  PO0_API_HOST,
  po0TokenLabel,
  samePo0C24,
  type Po0TokenResult,
  type Po0WhitelistEntry
} from '../../shared/po0'

interface Response {
  status: number
  body: string
}

export class Po0Client {
  constructor(
    private readonly transport?: (
      method: string,
      token: string,
      timeout: number,
      signal?: AbortSignal
    ) => Promise<Response>
  ) {}

  private agent = new https.Agent({ keepAlive: true, timeout: 30000 })

  reset(): void {
    this.agent.destroy()
    this.agent = new https.Agent({ keepAlive: true, timeout: 30000 })
  }

  private send(
    method: string,
    token: string,
    timeout: number,
    signal?: AbortSignal
  ): Promise<Response> {
    // Explicit Agent: never use the renderer's system proxy, environment proxy or Mihomo mixed port.
    return new Promise((resolve, reject) => {
      const path = `/api/firewall/${encodeURIComponent(token)}${method === 'POST' ? '/add' : ''}`
      const request = https.request(
        {
          host: PO0_API_HOST,
          port: 443,
          path,
          method,
          agent: this.agent,
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
            : AbortSignal.timeout(timeout)
        },
        (response) => {
          const chunks: Buffer[] = []
          let length = 0
          response.on('data', (chunk: Buffer) => {
            length += chunk.length
            if (length > 1024 * 1024) {
              request.destroy(new Error('Response too large'))
              return
            }
            chunks.push(chunk)
          })
          response.on('end', () =>
            resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString() })
          )
          response.on('error', reject)
        }
      )
      request.on('error', reject)
      request.end()
    })
  }

  async call(
    token: string,
    name: string,
    method: 'GET' | 'POST',
    poll = false,
    signal?: AbortSignal
  ): Promise<Po0TokenResult> {
    const attempts = poll ? 1 : 3
    let lastError = ''
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (signal?.aborted) break
      if (attempt) {
        try {
          await delay(1500 * attempt, undefined, { signal })
        } catch {
          break
        }
      }
      try {
        const response = await (this.transport ?? this.send.bind(this))(
          method,
          token,
          // The polling interval is the delay between rounds, not the request deadline.
          // Allow a slow TLS handshake without aborting every read-only check.
          poll ? 15000 : 20000,
          signal
        )
        let data: Record<string, unknown> | undefined
        try {
          const decoded: unknown = JSON.parse(response.body)
          if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
            data = decoded as Record<string, unknown>
          }
        } catch {
          // A bare 400 or a 5xx may be transient; structured rejection is final.
        }
        if (
          response.status >= 500 ||
          (response.status !== 403 && (response.status < 200 || response.status >= 300) && !data)
        ) {
          lastError = `HTTP ${response.status}`
          continue
        }
        const result: Po0TokenResult = { token, name, type: 'error', whitelist: [] }
        if (typeof data?.currentIp === 'string') result.currentIp = data.currentIp
        if (!data) {
          result.message = `HTTP ${response.status}: ${response.body.slice(0, 80)}`
        } else if (response.status < 200 || response.status >= 300) {
          result.type = 'rejected'
          result.message = String(
            data.message ?? data.msg ?? data.error ?? `HTTP ${response.status}`
          )
        } else if (Array.isArray(data.whitelist)) {
          result.whitelist = data.whitelist.map((entry: unknown): Po0WhitelistEntry => {
            if (entry && typeof entry === 'object' && 'ip' in entry) {
              const item = entry as { ip: unknown; slot?: unknown }
              return {
                ip: String(item.ip),
                ...(typeof item.slot === 'number' ? { slot: item.slot } : {})
              }
            }
            return { ip: String(entry) }
          })
          if (typeof data.limit === 'number') result.limit = data.limit
          result.type =
            data.enabled === false
              ? 'disabled'
              : result.whitelist.some((entry) => samePo0C24(entry.ip, result.currentIp))
                ? 'applied'
                : 'notApplied'
        } else {
          result.message = 'Invalid server response'
        }
        if (result.message) result.message = result.message.replaceAll(token, po0TokenLabel(token))
        return result
      } catch (error) {
        if (signal?.aborted) break
        // Node drops broken or aborted sockets from the Agent automatically. Destroying
        // the shared Agent here would also abort other tokens' in-flight requests.
        lastError = String(error).replaceAll(token, po0TokenLabel(token))
      }
    }
    return { token, name, type: 'error', message: lastError, whitelist: [] }
  }
}
