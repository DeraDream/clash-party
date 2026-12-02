import { useCallback, useEffect, useState } from 'react'
import { Button, Card, CardBody, Chip, Input, Progress, Switch } from '@heroui/react'
import { useTranslation } from 'react-i18next'
import BasePage from '@renderer/components/base/base-page'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { getPo0State, patchAppConfig as patchPo0Config, runPo0 } from '@renderer/utils/ipc'
import {
  DEFAULT_PO0_SETTINGS,
  isPo0Token,
  normalizePo0Settings,
  po0TokenLabel,
  samePo0C24,
  type Po0Settings,
  type Po0State
} from '../../../shared/po0'

const Po0Page: React.FC = () => {
  const { t } = useTranslation()
  const { appConfig, mutateAppConfig } = useAppConfig()
  const settings = normalizePo0Settings(appConfig?.po0 ?? DEFAULT_PO0_SETTINGS)
  const [state, setState] = useState<Po0State>({ running: false, results: [] })
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [interval, setIntervalValue] = useState(String(settings.pollSeconds))
  const [error, setError] = useState('')

  useEffect(() => setIntervalValue(String(settings.pollSeconds)), [settings.pollSeconds])
  useEffect(() => {
    let active = true
    const refresh = (): void => {
      void getPo0State()
        .then((next) => {
          if (active) setState(next)
        })
        .catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 1500)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  const save = useCallback(
    async (next: Po0Settings): Promise<boolean> => {
      try {
        await patchPo0Config({ po0: next })
        mutateAppConfig()
        setError('')
        return true
      } catch (cause) {
        setError(String(cause))
        return false
      }
    },
    [mutateAppConfig]
  )

  const action = async (kind: 'query' | 'whitelist'): Promise<void> => {
    setBusy(true)
    try {
      setState(await runPo0(kind))
      setError('')
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }

  const applied = state.results.filter((result) => result.type === 'applied').length
  const exit = state.results.find((result) => result.currentIp)?.currentIp
  const title = !settings.enable
    ? t('po0.off')
    : settings.tokens.length === 0
      ? t('po0.noToken')
      : state.results.length === 0
        ? t('po0.waiting')
        : applied === state.results.length
          ? t('po0.applied')
          : t('po0.partial', { applied, total: state.results.length })

  return (
    <BasePage title={t('po0.title')}>
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4 pb-10">
        <Card>
          <CardBody className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xl font-semibold">{title}</h2>
              <p className="text-small text-default-500">
                {exit ? `${t('po0.exit')}: ${exit}` : t('po0.noExit')} ·{' '}
                {state.lastRunAt ? new Date(state.lastRunAt).toLocaleString() : t('po0.never')} ·{' '}
                {settings.pollSeconds}s
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="bordered"
                isDisabled={!settings.enable || !settings.tokens.length || busy}
                onPress={() => void action('query')}
              >
                {t('po0.query')}
              </Button>
              <Button
                color="primary"
                isDisabled={!settings.enable || !settings.tokens.length || busy}
                isLoading={busy}
                onPress={() => void action('whitelist')}
              >
                {t('po0.whitelistNow')}
              </Button>
            </div>
          </CardBody>
        </Card>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <Card>
          <CardBody className="flex flex-col gap-4 p-5">
            <Switch
              isSelected={settings.enable}
              onValueChange={(enable) => void save({ ...settings, enable })}
            >
              {t('po0.auto')}
            </Switch>
            <Input
              type="number"
              min={1}
              max={3600}
              label={t('po0.interval')}
              description={t('po0.intervalHint')}
              value={interval}
              onValueChange={setIntervalValue}
              onBlur={() => {
                const seconds = Number(interval)
                if (Number.isInteger(seconds) && seconds >= 1 && seconds <= 3600)
                  void save({ ...settings, pollSeconds: seconds })
                else setIntervalValue(String(settings.pollSeconds))
              }}
            />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="flex flex-col gap-3 p-5">
            <h2 className="text-lg font-semibold">{t('po0.tokens')}</h2>
            {settings.tokens.map((entry) => (
              <div
                key={entry.token}
                className="flex items-center justify-between gap-3 rounded-lg bg-default-100 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{entry.name || po0TokenLabel(entry.token)}</p>
                  {entry.name && (
                    <p className="text-small text-default-500">{po0TokenLabel(entry.token)}</p>
                  )}
                </div>
                <div className="flex gap-1">
                  <Button
                    variant="light"
                    onPress={() => {
                      setEditing(entry.token)
                      setName(entry.name)
                      setToken(entry.token)
                    }}
                  >
                    {t('po0.edit')}
                  </Button>
                  <Button
                    color="danger"
                    variant="light"
                    onPress={() =>
                      void save({
                        ...settings,
                        tokens: settings.tokens.filter((item) => item.token !== entry.token)
                      })
                    }
                  >
                    {t('po0.delete')}
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input label={t('po0.name')} value={name} onValueChange={setName} />
              <Input
                type="password"
                label="pgnfw_ token"
                value={token}
                onValueChange={setToken}
                isInvalid={!!token && !isPo0Token(token)}
              />
              <Button
                color="primary"
                variant="flat"
                className="shrink-0 self-center"
                onPress={() => {
                  if (!isPo0Token(token)) {
                    setError(t('po0.invalid'))
                    return
                  }
                  if (
                    settings.tokens.some((item) => item.token === token && item.token !== editing)
                  ) {
                    setError(t('po0.duplicate'))
                    return
                  }
                  const next: Po0Settings = {
                    ...settings,
                    tokens: editing
                      ? settings.tokens.map((item) =>
                          item.token === editing ? { token, name: name.trim() } : item
                        )
                      : [...settings.tokens, { token, name: name.trim() }]
                  }
                  void save(next).then((saved) => {
                    if (!saved) return
                    setToken('')
                    setName('')
                    setEditing(null)
                  })
                }}
              >
                {t(editing ? 'po0.save' : 'po0.add')}
              </Button>
              {editing && (
                <Button
                  variant="light"
                  onPress={() => {
                    setEditing(null)
                    setToken('')
                    setName('')
                  }}
                >
                  {t('po0.cancel')}
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
        <h2 className="text-lg font-semibold">{t('po0.whitelist')}</h2>
        {state.results.map((result) => (
          <Card key={result.token}>
            <CardBody className="flex flex-col gap-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{result.name || po0TokenLabel(result.token)}</span>
                <Chip
                  color={
                    result.type === 'applied'
                      ? 'success'
                      : result.type === 'error' || result.type === 'rejected'
                        ? 'danger'
                        : 'warning'
                  }
                  size="sm"
                >
                  {t(`po0.result.${result.type}`)}
                </Chip>
              </div>
              <p className="text-small text-default-500">
                {result.currentIp ? `${t('po0.exit')}: ${result.currentIp}` : t('po0.noExit')}
                {result.message && ` · ${result.message}`}
              </p>
              {result.limit !== undefined && (
                <Progress
                  label={t('po0.usage', { used: result.whitelist.length, limit: result.limit })}
                  value={
                    result.limit ? Math.min(100, (result.whitelist.length / result.limit) * 100) : 0
                  }
                />
              )}
              <div className="flex flex-wrap gap-2">
                {result.whitelist.map((entry, index) => (
                  <Chip
                    key={`${entry.ip}-${index}`}
                    color={samePo0C24(entry.ip, result.currentIp) ? 'primary' : 'default'}
                    variant="flat"
                    size="sm"
                  >
                    {entry.slot !== undefined ? '📌 ' : ''}
                    {entry.ip}
                  </Chip>
                ))}
              </div>
            </CardBody>
          </Card>
        ))}
        <p className="text-small text-default-500">{t('po0.directTip')}</p>
      </div>
    </BasePage>
  )
}

export default Po0Page
