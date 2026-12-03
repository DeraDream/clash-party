import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Po0Page from './po0'

const mock = vi.hoisted(() => ({
  state: [] as unknown[],
  cursor: 0,
  config: {
    po0: {
      enable: true,
      pollSeconds: 5,
      tokens: [{ token: 'pgnfw_existing', name: 'Server', enabled: true }]
    }
  },
  patch: vi.fn(async (_config: unknown) => {}),
  mutate: vi.fn(),
  run: vi.fn(async (_kind: string) => ({ running: false, results: [] }))
}))

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState(initial: unknown) {
    const slot = mock.cursor++
    if (!(slot in mock.state))
      mock.state[slot] = typeof initial === 'function' ? initial() : initial
    return [
      mock.state[slot],
      (next: unknown) => {
        mock.state[slot] = typeof next === 'function' ? next(mock.state[slot]) : next
      }
    ]
  },
  useEffect: () => {},
  useRef: (initial: unknown) => ({ current: initial }),
  useCallback: (callback: unknown) => callback
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@renderer/components/base/base-page', () => ({ default: 'BasePage' }))
vi.mock('@renderer/hooks/use-app-config', () => ({
  useAppConfig: () => ({ appConfig: mock.config, mutateAppConfig: mock.mutate })
}))
vi.mock('@renderer/utils/ipc', () => ({
  getPo0State: vi.fn(async () => ({ results: [], running: false })),
  runPo0: mock.run,
  patchAppConfig: mock.patch
}))

function elements(node: ReactNode): ReactElement<{ children?: ReactNode; className?: string }>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<{ children?: ReactNode; className?: string }>(node)) return []
  return [node, ...elements(node.props.children)]
}

function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return text(node.props.children)
  return typeof node === 'string' || typeof node === 'number' ? String(node) : ''
}

function button(
  page: ReactNode,
  label: string
): ReactElement<{
  onClick: () => void
  disabled?: boolean
}> {
  const match = elements(page).find(
    (item) => item.type === 'button' && text(item.props.children) === label
  )
  if (!match) throw new Error(`Missing button ${label}`)
  return match as ReactElement<{ onClick: () => void; disabled?: boolean }>
}

function input(
  page: ReactNode,
  label: string,
  disabled = false
): ReactElement<{
  value: string
  onChange: (event: { target: { value: string } }) => void
  disabled?: boolean
}> {
  const match = elements(page).find(
    (item) =>
      item.type === 'input' &&
      (item.props as { 'aria-label'?: string; disabled?: boolean })['aria-label'] === label &&
      Boolean((item.props as { disabled?: boolean }).disabled) === disabled
  )
  if (!match) throw new Error(`Missing input ${label}`)
  return match as ReactElement<{
    value: string
    onChange: (event: { target: { value: string } }) => void
    disabled?: boolean
  }>
}

function render(): ReactNode {
  mock.cursor = 0
  const tree = Po0Page({})
  if (tree instanceof Promise) throw new Error('Expected a synchronous page')
  return tree
}

function submitAdd(): void {
  const form = elements(render()).find((item) => item.type === 'form') as ReactElement<{
    onSubmit: (event: { preventDefault: () => void }) => void
  }>
  form.props.onSubmit({ preventDefault: vi.fn() })
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.state = []
  mock.config = {
    po0: {
      enable: true,
      pollSeconds: 5,
      tokens: [{ token: 'pgnfw_existing', name: 'Server', enabled: true }]
    }
  }
})

describe('po0 redesigned page', () => {
  it('uses the persisted auto toggle and interval presets rather than a local scheduler', async () => {
    const toggle = elements(render()).find(
      (item) => item.type === 'input' && (item.props as { role?: string }).role === 'switch'
    ) as ReactElement<{
      onChange: (event: { target: { checked: boolean } }) => void
    }>
    toggle.props.onChange({ target: { checked: false } })
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: { enable: false, pollSeconds: 5, tokens: mock.config.po0.tokens }
      })
    )
    button(render(), '15s').props.onClick()
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: { enable: true, pollSeconds: 15, tokens: mock.config.po0.tokens }
      })
    )
  })

  it('queries and whitelists through IPC without making up results', async () => {
    button(render(), 'po0.query').props.onClick()
    await vi.waitFor(() => expect(mock.run).toHaveBeenCalledWith('query', undefined))
    button(render(), 'po0.whitelistNow').props.onClick()
    await vi.waitFor(() => expect(mock.run).toHaveBeenCalledWith('whitelist', undefined))
  })

  it('persists the per-token switch, excludes disabled accounts and supports targeted whitelist', async () => {
    const toggle = elements(render()).find(
      (item) =>
        item.type === 'input' &&
        (item.props as { 'aria-label'?: string })['aria-label'] === 'po0.toggleToken'
    ) as ReactElement<{
      checked: boolean
      onChange: (event: { target: { checked: boolean } }) => void
    }>
    expect(toggle.props.checked).toBe(true)
    toggle.props.onChange({ target: { checked: false } })
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: {
          enable: true,
          pollSeconds: 5,
          tokens: [{ token: 'pgnfw_existing', name: 'Server', enabled: false }]
        }
      })
    )
    mock.config.po0.tokens[0].enabled = false
    const disabled = render()
    expect(text(disabled)).toContain('po0.noEnabledToken')
    expect(button(disabled, 'po0.query').props.disabled).toBe(true)
    expect(
      elements(disabled).some(
        (item) => item.type === 'button' && text(item.props.children) === 'po0.whitelistOne'
      )
    ).toBe(false)
    mock.config.po0.tokens[0].enabled = true
    button(render(), 'po0.whitelistOne').props.onClick()
    await vi.waitFor(() => expect(mock.run).toHaveBeenCalledWith('whitelist', 'pgnfw_existing'))
  })

  it('edits an existing token without sending intermediate changes', async () => {
    button(render(), 'po0.edit').props.onClick()
    expect(mock.patch).not.toHaveBeenCalled()
    expect(input(render(), 'pgnfw_ token', false).props.value).toBe('pgnfw_existing')
    input(render(), 'pgnfw_ token', false).props.onChange({
      target: { value: 'pgnfw_replacement' }
    })
    // The add-token fields are disabled while editing.
    expect(
      elements(render()).some(
        (item) =>
          item.type === 'input' &&
          (item.props as { 'aria-label'?: string; disabled?: boolean })['aria-label'] ===
            'po0.name' &&
          (item.props as { disabled?: boolean }).disabled
      )
    ).toBe(true)
    button(render(), 'po0.save').props.onClick()
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: {
          enable: true,
          pollSeconds: 5,
          tokens: [{ token: 'pgnfw_replacement', name: 'Server', enabled: true }]
        }
      })
    )
    expect(mock.mutate).toHaveBeenCalledOnce()
  })

  it('rejects invalid and duplicate tokens, and only deletes after confirmation', async () => {
    input(render(), 'pgnfw_ token').props.onChange({ target: { value: 'invalid' } })
    submitAdd()
    expect(mock.patch).not.toHaveBeenCalled()
    expect(elements(render()).some((item) => item.props.children === 'po0.invalid')).toBe(true)

    input(render(), 'pgnfw_ token').props.onChange({ target: { value: 'pgnfw_existing' } })
    submitAdd()
    expect(mock.patch).not.toHaveBeenCalled()
    expect(elements(render()).some((item) => item.props.children === 'po0.duplicate')).toBe(true)

    button(render(), 'po0.delete').props.onClick()
    expect(mock.patch).not.toHaveBeenCalled()
    button(render(), 'po0.confirmDelete').props.onClick()
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: { enable: true, pollSeconds: 5, tokens: [] }
      })
    )
  })

  it('adds a token through persistent config and hides the full token by default', async () => {
    input(render(), 'po0.name').props.onChange({ target: { value: 'New server' } })
    input(render(), 'pgnfw_ token').props.onChange({ target: { value: 'pgnfw_added' } })
    submitAdd()
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: {
          enable: true,
          pollSeconds: 5,
          tokens: [
            { token: 'pgnfw_existing', name: 'Server', enabled: true },
            { token: 'pgnfw_added', name: 'New server', enabled: true }
          ]
        }
      })
    )
    expect(mock.mutate).toHaveBeenCalledOnce()
    expect(text(render())).not.toContain('pgnfw_existing')
  })

  it('renders actual per-token results and follows app theme classes', () => {
    mock.state[0] = {
      running: false,
      lastRunAt: 1700000000000,
      lastRunKind: 'poll',
      results: [
        {
          token: 'pgnfw_existing',
          name: 'Server',
          type: 'applied',
          currentIp: '61.141.183.123',
          whitelist: [{ ip: '61.141.183.0/24', slot: 1 }],
          limit: 5
        }
      ]
    }
    const page = render()
    expect(text(page)).toContain('61.141.183.0/24')
    expect(text(page)).toContain('po0.result.applied')
    expect(
      elements(page).some(
        (item) =>
          typeof item.props.className === 'string' && item.props.className.includes('bg-content1')
      )
    ).toBe(true)
  })

  it('shows a countdown and progress from the main-process schedule, not a simulated interval', () => {
    const now = Date.now()
    mock.state[0] = { running: false, results: [], nextPollAt: now + 5000, nextPollDelayMs: 5000 }
    mock.state[1] = now
    const progress = (page: ReactNode): number => {
      const bar = elements(page).find(
        (item) =>
          item.type === 'div' &&
          (item.props as { role?: string })['role'] === 'progressbar' &&
          (item.props as { 'aria-label'?: string })['aria-label'] === 'po0.nextCheck'
      )
      return (bar?.props as { 'aria-valuenow'?: number })['aria-valuenow'] ?? -1
    }
    expect(progress(render())).toBe(0)
    mock.state[1] = now + 2500
    expect(progress(render())).toBe(50)
    mock.state[1] = now + 5000
    expect(progress(render())).toBe(100)
    mock.config.po0.enable = false
    const paused = render()
    expect(progress(paused)).toBe(0)
    expect(text(paused)).toContain('po0.paused')
  })

  it('preserves the editor and reports a failed save', async () => {
    mock.patch.mockRejectedValueOnce(new Error('write failed'))
    button(render(), 'po0.edit').props.onClick()
    button(render(), 'po0.save').props.onClick()
    await vi.waitFor(() =>
      expect(elements(render()).some((item) => item.props.children === 'Error: write failed')).toBe(
        true
      )
    )
    expect(input(render(), 'pgnfw_ token').props.value).toBe('pgnfw_existing')
  })
})
