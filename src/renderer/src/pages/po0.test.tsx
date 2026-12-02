import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Po0Page from './po0'

const mock = vi.hoisted(() => ({
  state: [] as unknown[],
  cursor: 0,
  config: {
    po0: { enable: true, pollSeconds: 5, tokens: [{ token: 'pgnfw_existing', name: 'Server' }] }
  },
  patch: vi.fn(async (_config: unknown) => {}),
  mutate: vi.fn()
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
  useCallback: (callback: unknown) => callback
}))
vi.mock('@heroui/react', () =>
  Object.fromEntries(
    ['Button', 'Card', 'CardBody', 'Chip', 'Input', 'Progress', 'Switch'].map((name) => [
      name,
      name
    ])
  )
)
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@renderer/components/base/base-page', () => ({ default: 'BasePage' }))
vi.mock('@renderer/hooks/use-app-config', () => ({
  useAppConfig: () => ({ appConfig: mock.config, mutateAppConfig: mock.mutate })
}))
vi.mock('@renderer/utils/ipc', () => ({
  getPo0State: vi.fn(async () => ({ results: [], running: false })),
  runPo0: vi.fn(),
  patchAppConfig: mock.patch
}))

function elements(node: ReactNode): ReactElement<{ children?: ReactNode }>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<{ children?: ReactNode }>(node)) return []
  return [node, ...elements(node.props.children)]
}

function element<P>(node: ReactNode, type: string, label?: string): ReactElement<P> {
  const found = elements(node).find(
    (item) =>
      item.type === type &&
      (label === undefined ||
        item.props.children === label ||
        (item.props as { label?: string }).label === label)
  )
  if (!found) throw new Error(`Missing ${type} ${label}`)
  return found as ReactElement<P>
}

function render(): ReactNode {
  mock.cursor = 0
  const tree = Po0Page({})
  if (tree instanceof Promise) throw new Error('Expected a synchronous page')
  return tree
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.state = []
  mock.config = {
    po0: { enable: true, pollSeconds: 5, tokens: [{ token: 'pgnfw_existing', name: 'Server' }] }
  }
})

describe('po0 page interactions', () => {
  it('edits an existing token without sending intermediate changes and refreshes after saving', async () => {
    const page = render()
    element<{ onPress: () => void }>(page, 'Button', 'po0.edit').props.onPress()
    expect(mock.patch).not.toHaveBeenCalled()
    const editor = render()
    const tokenField = element<{ value: string; onValueChange: (value: string) => void }>(
      editor,
      'Input',
      'pgnfw_ token'
    )
    expect(tokenField.props.value).toBe('pgnfw_existing')
    tokenField.props.onValueChange('pgnfw_replacement')
    const nameField = element<{ onValueChange: (value: string) => void }>(
      render(),
      'Input',
      'po0.name'
    )
    nameField.props.onValueChange('New name')
    element<{ onPress: () => void }>(render(), 'Button', 'po0.save').props.onPress()
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: {
          enable: true,
          pollSeconds: 5,
          tokens: [{ token: 'pgnfw_replacement', name: 'New name' }]
        }
      })
    )
    expect(mock.mutate).toHaveBeenCalledOnce()
  })

  it('rejects invalid and duplicate tokens without changing config', () => {
    const tokenInput = element<{ onValueChange: (value: string) => void }>(
      render(),
      'Input',
      'pgnfw_ token'
    )
    tokenInput.props.onValueChange('invalid')
    element<{ onPress: () => void }>(render(), 'Button', 'po0.add').props.onPress()
    expect(mock.patch).not.toHaveBeenCalled()
    expect(elements(render()).some((item) => item.props.children === 'po0.invalid')).toBe(true)

    element<{ onValueChange: (value: string) => void }>(
      render(),
      'Input',
      'pgnfw_ token'
    ).props.onValueChange('pgnfw_existing')
    element<{ onPress: () => void }>(render(), 'Button', 'po0.add').props.onPress()
    expect(mock.patch).not.toHaveBeenCalled()
    expect(elements(render()).some((item) => item.props.children === 'po0.duplicate')).toBe(true)
  })

  it('deletes a token and toggles auto whitelist through persisted settings', async () => {
    element<{ onPress: () => void }>(render(), 'Button', 'po0.delete').props.onPress()
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: {
          enable: true,
          pollSeconds: 5,
          tokens: []
        }
      })
    )
    mock.patch.mockClear()
    element<{ onValueChange: (enabled: boolean) => void }>(
      render(),
      'Switch',
      'po0.auto'
    ).props.onValueChange(false)
    await vi.waitFor(() =>
      expect(mock.patch).toHaveBeenCalledWith({
        po0: {
          enable: false,
          pollSeconds: 5,
          tokens: [{ token: 'pgnfw_existing', name: 'Server' }]
        }
      })
    )
  })

  it('keeps the edit form and shows an error when saving fails', async () => {
    mock.patch.mockRejectedValueOnce(new Error('write failed'))
    element<{ onPress: () => void }>(render(), 'Button', 'po0.edit').props.onPress()
    element<{ onPress: () => void }>(render(), 'Button', 'po0.save').props.onPress()
    await vi.waitFor(() =>
      expect(
        elements(render()).some(
          (item) => item.type === 'p' && item.props.children === 'Error: write failed'
        )
      ).toBe(true)
    )
    expect(element<{ value: string }>(render(), 'Input', 'pgnfw_ token').props.value).toBe(
      'pgnfw_existing'
    )
  })
})
