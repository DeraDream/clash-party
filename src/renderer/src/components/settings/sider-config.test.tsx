import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SiderConfig from './sider-config'

const mock = vi.hoisted(() => ({
  config: {} as Partial<IAppConfig>,
  patch: vi.fn()
}))

vi.mock('@heroui/react', () => ({ Radio: 'Radio', RadioGroup: 'RadioGroup' }))
vi.mock('@renderer/components/base/base-setting-card', () => ({ default: 'SettingCard' }))
vi.mock('@renderer/components/base/base-setting-item', () => ({ default: 'SettingItem' }))
vi.mock('@renderer/hooks/use-app-config', () => ({
  useAppConfig: () => ({ appConfig: mock.config, patchAppConfig: mock.patch })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function findElement(node: ReactNode, type: string): ReactElement<{ children?: ReactNode }> {
  if (Array.isArray(node)) {
    for (const child of node) {
      try {
        return findElement(child, type)
      } catch {
        // Search the next child.
      }
    }
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    if (node.type === type) return node
    return findElement(node.props.children, type)
  }
  throw new Error(`Missing ${type}`)
}

function po0Setting(): ReactElement<{ children?: ReactNode; title: string }> {
  const tree = SiderConfig({})
  if (tree instanceof Promise) throw new Error('Expected a synchronous settings page')
  const card = findElement(tree, 'SettingCard')
  const items = card.props.children as ReactNode[]
  const setting = items.find(
    (item): item is ReactElement<{ children?: ReactNode; title: string }> =>
      isValidElement<{ children?: ReactNode; title: string }>(item) &&
      item.props.title === 'po0.title'
  )
  if (!setting) throw new Error('Missing po0 setting')
  return setting
}

beforeEach(() => {
  mock.config = {}
  mock.patch.mockClear()
})

describe('po0 sidebar size setting', () => {
  it('defaults to small and persists large or hidden', () => {
    const group = findElement(po0Setting(), 'RadioGroup') as ReactElement<{
      value: string
      onValueChange: (value: string) => void
    }>
    expect(group.props.value).toBe('col-span-1')
    group.props.onValueChange('col-span-2')
    group.props.onValueChange('hidden')
    expect(mock.patch).toHaveBeenNthCalledWith(1, { po0CardStatus: 'col-span-2' })
    expect(mock.patch).toHaveBeenNthCalledWith(2, { po0CardStatus: 'hidden' })
  })

  it('displays a saved size', () => {
    mock.config = { po0CardStatus: 'col-span-2' }
    const group = findElement(po0Setting(), 'RadioGroup') as ReactElement<{ value: string }>
    expect(group.props.value).toBe('col-span-2')
  })
})
