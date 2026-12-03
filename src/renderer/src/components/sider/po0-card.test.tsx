import { isValidElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import Po0Card from './po0-card'

const mock = vi.hoisted(() => ({ config: {} as Partial<IAppConfig> }))

vi.mock('@heroui/react', () => ({
  Button: 'Button',
  Card: 'Card',
  CardBody: 'CardBody',
  CardFooter: 'CardFooter'
}))
vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: () => {},
    transform: null,
    transition: undefined,
    isDragging: false
  })
}))
vi.mock('@dnd-kit/utilities', () => ({ CSS: { Transform: { toString: () => '' } } }))
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: '/' }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@renderer/hooks/use-app-config', () => ({
  useAppConfig: () => ({ appConfig: mock.config })
}))
vi.mock('./sider-item', () => ({ default: 'SiderItem' }))

function cardClassName(iconOnly = false): string | undefined {
  const node = Po0Card({ iconOnly })
  if (!isValidElement<{ className?: string }>(node)) throw new Error('Expected a po0 card')
  return node.props.className
}

describe('po0 sidebar card', () => {
  it('defaults to small in both sidebar modes', () => {
    mock.config = {}
    expect(cardClassName()).toBe('col-span-1')
    expect(cardClassName(true)).toBe('col-span-1')
  })

  it.each(['col-span-2', 'hidden'] as const)('uses the saved %s size in both modes', (size) => {
    mock.config = { po0CardStatus: size }
    expect(cardClassName()).toBe(size)
    expect(cardClassName(true)).toBe(size)
  })
})
