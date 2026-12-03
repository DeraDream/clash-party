import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LuCheck,
  LuChevronDown,
  LuChevronUp,
  LuClock3,
  LuCopy,
  LuEye,
  LuEyeOff,
  LuPlus,
  LuRefreshCw,
  LuTerminal,
  LuZap
} from 'react-icons/lu'
import BasePage from '@renderer/components/base/base-page'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { getPo0State, patchAppConfig, runPo0 } from '@renderer/utils/ipc'
import {
  isPo0Token,
  normalizePo0Settings,
  po0TokenLabel,
  samePo0C24,
  type Po0Settings,
  type Po0State,
  type Po0TokenResult
} from '../../../shared/po0'

const surface = 'rounded-2xl border border-divider bg-content1 shadow-sm'
const inset = 'rounded-xl border border-divider bg-default-50'
const field =
  'min-w-0 rounded-lg border border-divider bg-content1 px-3 py-2 text-sm text-foreground outline-none transition focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20'
const softButton =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-divider bg-content1 px-4 py-2 text-sm font-medium transition hover:bg-default-100 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50'
const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50'
const smallButton =
  'rounded-lg px-2 py-1 text-xs text-default-500 transition hover:bg-default-200 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'

function resultTone(result: Po0TokenResult['type']): string {
  if (result === 'applied') return 'bg-success/15 text-success-700 dark:text-success-400'
  if (result === 'notApplied' || result === 'disabled')
    return 'bg-warning/15 text-warning-700 dark:text-warning-400'
  return 'bg-danger/15 text-danger'
}

const Po0Page: React.FC = () => {
  const { t } = useTranslation()
  const { appConfig, mutateAppConfig } = useAppConfig()
  const settings = normalizePo0Settings(appConfig?.po0)
  const [state, setState] = useState<Po0State>({ running: false, results: [] })
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState<'query' | 'whitelist' | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [intervalInput, setIntervalInput] = useState(String(settings.pollSeconds))
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [history, setHistory] = useState<Po0State[]>([])
  const lastRecorded = useRef<number | undefined>(undefined)

  useEffect(() => setIntervalInput(String(settings.pollSeconds)), [settings.pollSeconds])
  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(clock)
  }, [])
  useEffect(() => {
    let active = true
    const refresh = (): void => {
      void getPo0State()
        .then((next) => {
          if (active) setState(next)
        })
        .catch(() => {
          // Keep the last known state; a manual request will surface its own error.
        })
    }
    refresh()
    const timer = window.setInterval(refresh, 1500)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (!state.lastRunAt || state.lastRunAt === lastRecorded.current) return
    lastRecorded.current = state.lastRunAt
    setHistory((previous) => [state, ...previous].slice(0, 20))
  }, [state])

  const save = useCallback(
    async (next: Po0Settings): Promise<boolean> => {
      setSaving(true)
      try {
        await patchAppConfig({ po0: next })
        mutateAppConfig()
        setError('')
        return true
      } catch (cause) {
        setError(String(cause))
        return false
      } finally {
        setSaving(false)
      }
    },
    [mutateAppConfig]
  )

  const action = async (kind: 'query' | 'whitelist', targetToken?: string): Promise<void> => {
    if (busy || !settings.enable || !settings.tokens.some((entry) => entry.enabled !== false))
      return
    setBusy(kind)
    try {
      setState(await runPo0(kind, targetToken))
      setError('')
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(null)
    }
  }

  const resetForm = (): void => {
    setEditing(null)
    setName('')
    setToken('')
  }

  const submitToken = async (): Promise<void> => {
    if (saving) return
    if (!isPo0Token(token)) {
      setError(t('po0.invalid'))
      return
    }
    if (settings.tokens.some((entry) => entry.token === token && entry.token !== editing)) {
      setError(t('po0.duplicate'))
      return
    }
    const next = {
      ...settings,
      tokens: editing
        ? settings.tokens.map((entry) =>
            entry.token === editing ? { ...entry, token, name: name.trim() } : entry
          )
        : [...settings.tokens, { token, name: name.trim(), enabled: true }]
    }
    if (await save(next)) resetForm()
  }

  const copy = async (value: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setNotice(t('po0.copied'))
      window.setTimeout(() => setNotice(''), 2500)
    } catch (cause) {
      setError(String(cause))
    }
  }

  const activeTokens = settings.tokens.filter((entry) => entry.enabled !== false)
  const results = activeTokens.map((entry) => ({
    entry,
    result: state.results.find((result) => result.token === entry.token)
  }))
  const applied = results.filter(({ result }) => result?.type === 'applied').length
  const exit = results.find(({ result }) => result?.currentIp)?.result?.currentIp
  const title = !settings.enable
    ? t('po0.off')
    : !settings.tokens.length
      ? t('po0.noToken')
      : !activeTokens.length
        ? t('po0.noEnabledToken')
        : results.every(({ result }) => !result)
          ? t('po0.waiting')
          : applied === results.length
            ? t('po0.applied')
            : applied > 0
              ? t('po0.partial', { applied, total: results.length })
              : t('po0.notApplied')
  const ready = settings.enable && activeTokens.length > 0 && !busy && !saving
  const nextPollSeconds = state.nextPollAt
    ? Math.max(0, Math.ceil((state.nextPollAt - now) / 1000))
    : undefined
  const pollProgress =
    settings.enable && state.nextPollAt && state.nextPollDelayMs
      ? Math.max(
          0,
          Math.min(
            100,
            ((now - state.nextPollAt + state.nextPollDelayMs) / state.nextPollDelayMs) * 100
          )
        )
      : 0

  return (
    <BasePage title={t('po0.title')}>
      <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-5 p-4 pb-10 text-foreground sm:p-6">
        <div className="grid gap-5 lg:grid-cols-12">
          <section
            className={`${surface} flex flex-col justify-between gap-5 p-5 sm:p-6 lg:col-span-7`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full ${busy ? 'animate-pulse bg-primary' : applied === results.length && applied > 0 && settings.enable ? 'bg-success' : 'bg-warning'}`}
                  />
                  <h2 className="text-lg font-semibold">{title}</h2>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-default-500">
                  <span>{t('po0.exit')}</span>
                  {exit ? (
                    <button
                      type="button"
                      title={t('po0.copyExit')}
                      onClick={() => void copy(exit)}
                      className={`${inset} inline-flex items-center gap-2 px-2.5 py-1 font-mono font-semibold text-foreground hover:border-primary`}
                    >
                      {exit} <LuCopy aria-hidden="true" size={14} />
                    </button>
                  ) : (
                    <span>{t('po0.noExit')}</span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={softButton}
                  disabled={!ready}
                  onClick={() => void action('query')}
                >
                  <LuRefreshCw
                    aria-hidden="true"
                    size={15}
                    className={busy === 'query' ? 'animate-spin' : ''}
                  />
                  {t('po0.query')}
                </button>
                <button
                  type="button"
                  className={primaryButton}
                  disabled={!ready}
                  onClick={() => void action('whitelist')}
                >
                  <LuZap aria-hidden="true" size={15} /> {t('po0.whitelistNow')}
                </button>
              </div>
            </div>
            <div className="border-t border-divider pt-3 text-xs text-default-500">
              {t('po0.lastCheck')}:{' '}
              {state.lastRunAt ? new Date(state.lastRunAt).toLocaleString() : t('po0.never')}
              {state.lastRunKind ? ` · ${t(`po0.runKind.${state.lastRunKind}`)}` : ''}
            </div>
          </section>

          <section
            className={`${surface} flex flex-col justify-between gap-4 p-5 sm:p-6 lg:col-span-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-3 font-semibold">
                <input
                  type="checkbox"
                  role="switch"
                  className="peer sr-only"
                  checked={settings.enable}
                  disabled={saving || !appConfig}
                  onChange={(event) => void save({ ...settings, enable: event.target.checked })}
                />
                <span className="relative h-6 w-11 rounded-full bg-default-300 transition peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-primary peer-disabled:opacity-50 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:transition after:content-[''] peer-checked:after:translate-x-5" />
                {t('po0.auto')}
              </label>
              <div className="flex flex-wrap gap-1" aria-label={t('po0.interval')}>
                {[5, 15, 60, 300].map((seconds) => (
                  <button
                    key={seconds}
                    type="button"
                    disabled={saving || !appConfig}
                    onClick={() => {
                      setIntervalInput(String(seconds))
                      void save({ ...settings, pollSeconds: seconds })
                    }}
                    className={`rounded-lg px-2 py-1 font-mono text-xs transition hover:bg-default-100 ${settings.pollSeconds === seconds ? 'bg-primary/10 font-semibold text-primary' : 'text-default-500'}`}
                  >
                    {seconds}s
                  </button>
                ))}
              </div>
            </div>
            <label
              className={`${inset} flex flex-wrap items-center justify-between gap-2 p-3 text-sm`}
            >
              <span className="flex items-center gap-2">
                <LuClock3 aria-hidden="true" size={15} />
                {t('po0.interval')}
              </span>
              <input
                type="number"
                min={1}
                max={3600}
                value={intervalInput}
                aria-label={t('po0.interval')}
                disabled={saving || !appConfig}
                onChange={(event) => setIntervalInput(event.target.value)}
                onBlur={() => {
                  const seconds = Number(intervalInput)
                  if (Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600) {
                    if (seconds !== settings.pollSeconds)
                      void save({ ...settings, pollSeconds: seconds })
                  } else {
                    setIntervalInput(String(settings.pollSeconds))
                    setError(t('po0.intervalHint'))
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                className={`${field} w-24 text-right font-mono`}
              />
            </label>
            <div className="flex items-center gap-3 text-xs text-default-500">
              <div
                role="progressbar"
                aria-label={t('po0.nextCheck')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pollProgress)}
                className="h-1 flex-1 overflow-hidden rounded-full bg-default-200"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500"
                  style={{ width: `${pollProgress}%` }}
                />
              </div>
              <span role="timer" className="shrink-0 font-mono tabular-nums">
                {!settings.enable
                  ? t('po0.paused')
                  : !activeTokens.length
                    ? t('po0.noEnabledToken')
                    : nextPollSeconds !== undefined
                      ? t('po0.nextCheckSeconds', { seconds: nextPollSeconds })
                      : t('po0.checking')}
              </span>
            </div>
          </section>
        </div>

        {(error || notice) && (
          <p
            role="alert"
            className={`rounded-xl px-4 py-2 text-sm ${error ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success-700 dark:text-success-400'}`}
          >
            {error || notice}
          </p>
        )}

        <div className="grid min-w-0 gap-5 lg:grid-cols-12 lg:items-stretch">
          <section className={`${surface} flex min-w-0 flex-col overflow-hidden lg:col-span-5`}>
            <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-divider px-5 py-3">
              <h2 className="font-semibold">
                {t('po0.tokens')}{' '}
                <span className="ml-2 rounded-full bg-default-100 px-2 py-0.5 font-mono text-xs text-default-500">
                  {settings.tokens.length}
                </span>
              </h2>
              <span className="text-xs text-default-500">{t('po0.enabledHint')}</span>
            </header>
            <div className="flex h-[360px] flex-col gap-3 overflow-y-auto p-4 sm:p-5">
              {!settings.tokens.length && (
                <p
                  className={`${inset} flex flex-1 items-center justify-center p-4 text-center text-sm text-default-500`}
                >
                  {t('po0.noToken')}
                </p>
              )}
              {settings.tokens.map((entry) => (
                <div
                  key={entry.token}
                  className={`${inset} min-w-0 shrink-0 p-3 ${entry.enabled === false ? 'opacity-55' : ''}`}
                >
                  {editing === entry.token ? (
                    <div className="flex flex-col gap-2">
                      <input
                        aria-label={t('po0.name')}
                        className={field}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder={t('po0.name')}
                      />
                      <input
                        aria-label="pgnfw_ token"
                        className={`${field} font-mono`}
                        type="password"
                        value={token}
                        onChange={(event) => setToken(event.target.value)}
                      />
                      <div className="flex justify-end gap-2">
                        <button type="button" className={smallButton} onClick={resetForm}>
                          {t('po0.cancel')}
                        </button>
                        <button
                          type="button"
                          className={smallButton}
                          disabled={saving}
                          onClick={() => void submitToken()}
                        >
                          {t('po0.save')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={entry.enabled !== false}
                          disabled={saving || !appConfig}
                          aria-label={t('po0.toggleToken', {
                            name: entry.name || po0TokenLabel(entry.token)
                          })}
                          className="size-4 shrink-0 cursor-pointer accent-primary"
                          onChange={(event) =>
                            void save({
                              ...settings,
                              tokens: settings.tokens.map((item) =>
                                item.token === entry.token
                                  ? { ...item, enabled: event.target.checked }
                                  : item
                              )
                            })
                          }
                        />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold">
                            {entry.name || po0TokenLabel(entry.token)}
                          </div>
                          <div className="mt-1 flex items-center gap-1">
                            <code className="truncate text-xs text-default-500">
                              {revealed === entry.token ? entry.token : po0TokenLabel(entry.token)}
                            </code>
                            <button
                              type="button"
                              className={smallButton}
                              aria-label={
                                revealed === entry.token ? t('po0.hideToken') : t('po0.showToken')
                              }
                              onClick={() =>
                                setRevealed(revealed === entry.token ? null : entry.token)
                              }
                            >
                              {revealed === entry.token ? (
                                <LuEyeOff aria-hidden="true" size={14} />
                              ) : (
                                <LuEye aria-hidden="true" size={14} />
                              )}
                            </button>
                            <button
                              type="button"
                              className={smallButton}
                              aria-label={t('po0.copyToken')}
                              onClick={() => void copy(entry.token)}
                            >
                              <LuCopy aria-hidden="true" size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        {confirmDelete === entry.token ? (
                          <>
                            <button
                              type="button"
                              className={`${smallButton} text-danger`}
                              disabled={saving}
                              onClick={() => {
                                void save({
                                  ...settings,
                                  tokens: settings.tokens.filter(
                                    (item) => item.token !== entry.token
                                  )
                                }).then((ok) => {
                                  if (ok) setConfirmDelete(null)
                                })
                              }}
                            >
                              {t('po0.confirmDelete')}
                            </button>
                            <button
                              type="button"
                              className={smallButton}
                              onClick={() => setConfirmDelete(null)}
                            >
                              {t('po0.cancel')}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={smallButton}
                              onClick={() => {
                                setConfirmDelete(null)
                                setEditing(entry.token)
                                setName(entry.name)
                                setToken(entry.token)
                              }}
                            >
                              {t('po0.edit')}
                            </button>
                            <button
                              type="button"
                              className={`${smallButton} text-danger`}
                              onClick={() => setConfirmDelete(entry.token)}
                            >
                              {t('po0.delete')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <form
              className="flex flex-wrap items-center gap-2 border-t border-divider bg-default-50 p-3 sm:flex-nowrap sm:p-4"
              onSubmit={(event) => {
                event.preventDefault()
                void submitToken()
              }}
            >
              <input
                className={`${field} w-full sm:w-[30%]`}
                aria-label={t('po0.name')}
                placeholder={t('po0.name')}
                value={editing ? '' : name}
                disabled={!!editing}
                onChange={(event) => setName(event.target.value)}
              />
              <input
                className={`${field} min-w-0 flex-1 font-mono`}
                aria-label="pgnfw_ token"
                placeholder="pgnfw_ token"
                type="password"
                value={editing ? '' : token}
                disabled={!!editing}
                onChange={(event) => setToken(event.target.value)}
              />
              <button
                className={softButton}
                type="submit"
                disabled={!!editing || saving || !appConfig}
              >
                <LuPlus aria-hidden="true" size={15} />
                {t('po0.add')}
              </button>
            </form>
          </section>

          <section className={`${surface} flex min-w-0 flex-col overflow-hidden lg:col-span-7`}>
            <header className="flex min-h-14 items-center justify-between gap-2 border-b border-divider px-5 py-3">
              <h2 className="font-semibold">
                {t('po0.whitelist')}{' '}
                <span className="ml-2 text-xs font-normal text-default-500">
                  {t('po0.coverage', { applied, total: activeTokens.length })}
                </span>
              </h2>
            </header>
            <div className="flex h-[360px] flex-col gap-3 overflow-y-auto p-4 sm:p-5">
              {!activeTokens.length && (
                <p
                  className={`${inset} flex flex-1 items-center justify-center p-4 text-center text-sm text-default-500`}
                >
                  {settings.tokens.length ? t('po0.noEnabledToken') : t('po0.noToken')}
                </p>
              )}
              {results.map(({ entry, result }) => (
                <article key={entry.token} className={`${inset} min-w-0 shrink-0 p-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="min-w-0 truncate text-sm font-semibold">
                        {entry.name || po0TokenLabel(entry.token)}
                      </h3>
                      {ready && result?.type !== 'applied' && (
                        <button
                          type="button"
                          className="text-xs font-medium text-primary hover:underline"
                          onClick={() => void action('whitelist', entry.token)}
                        >
                          {t('po0.whitelistOne')}
                        </button>
                      )}
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${result ? resultTone(result.type) : 'bg-default-200 text-default-500'}`}
                    >
                      {result ? t(`po0.result.${result.type}`) : t('po0.waiting')}
                    </span>
                  </div>
                  <p className="mt-2 break-words text-xs text-default-500">
                    {t('po0.exit')}: {result?.currentIp || t('po0.noExit')}
                    {result?.message ? ` · ${result.message}` : ''}
                  </p>
                  {result?.limit !== undefined && (
                    <div className="mt-3">
                      <div className="mb-1.5 text-xs text-default-500">
                        {t('po0.usage', { used: result.whitelist.length, limit: result.limit })}
                      </div>
                      <div
                        role="progressbar"
                        aria-label={t('po0.whitelist')}
                        aria-valuenow={result.whitelist.length}
                        aria-valuemax={result.limit}
                        aria-valuemin={0}
                        className="h-1.5 overflow-hidden rounded-full bg-default-200"
                      >
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${result.limit > 0 ? Math.min(100, (result.whitelist.length / result.limit) * 100) : 0}%`
                          }}
                        />
                      </div>
                    </div>
                  )}
                  {!!result?.whitelist.length && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {result.whitelist.map((item, index) => (
                        <button
                          key={`${item.ip}-${index}`}
                          type="button"
                          title={t('po0.copyExit')}
                          onClick={() => void copy(item.ip)}
                          className={`rounded-lg border px-2.5 py-1 font-mono text-xs transition hover:border-primary ${samePo0C24(item.ip, result.currentIp) ? 'border-primary/30 bg-primary/10 text-primary' : 'border-divider bg-content1 text-default-500'}`}
                        >
                          {item.slot !== undefined ? '📌 ' : ''}
                          {item.ip}
                          {samePo0C24(item.ip, result.currentIp) ? (
                            <LuCheck className="ml-1 inline" aria-hidden="true" size={12} />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-t border-divider bg-default-50 px-4 py-3 text-xs text-default-500">
              <span>{t('po0.listHint')}</span>
              {ready && applied < activeTokens.length && (
                <button
                  type="button"
                  className="font-medium text-primary hover:underline"
                  onClick={() => void action('whitelist')}
                >
                  {t('po0.whitelistNow')}
                </button>
              )}
            </div>
          </section>
        </div>

        <footer className={`${surface} overflow-hidden text-xs text-default-500`}>
          {showHistory && (
            <div className="max-h-36 overflow-y-auto border-b border-divider p-4">
              <div className="mb-2 flex items-center justify-between">
                <strong className="flex items-center gap-2 text-foreground">
                  <LuTerminal aria-hidden="true" />
                  {t('po0.history')}
                </strong>
                <button type="button" className={smallButton} onClick={() => setHistory([])}>
                  {t('po0.clear')}
                </button>
              </div>
              {history.length
                ? history.map((item) => (
                    <div
                      key={item.lastRunAt}
                      className="flex flex-wrap justify-between gap-2 border-t border-divider py-1.5"
                    >
                      <span>
                        {item.lastRunAt && new Date(item.lastRunAt).toLocaleString()} ·{' '}
                        {item.lastRunKind && t(`po0.runKind.${item.lastRunKind}`)}
                      </span>
                      <span>
                        {t('po0.coverage', {
                          applied: item.results.filter((result) => result.type === 'applied')
                            .length,
                          total: item.results.length
                        })}
                      </span>
                    </div>
                  ))
                : t('po0.noHistory')}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 p-4">
            <span>{t('po0.directTip')}</span>
            <button
              type="button"
              className={`${smallButton} flex shrink-0 items-center gap-1`}
              onClick={() => setShowHistory(!showHistory)}
            >
              {t('po0.history')} ({history.length}){' '}
              {showHistory ? (
                <LuChevronDown aria-hidden="true" />
              ) : (
                <LuChevronUp aria-hidden="true" />
              )}
            </button>
          </div>
        </footer>
      </div>
    </BasePage>
  )
}

export default Po0Page
