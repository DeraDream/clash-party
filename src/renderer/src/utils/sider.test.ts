import { describe, expect, it } from 'vitest'
import { getSiderCardByPath, mergeSiderOrder } from './sider'

describe('po0 sidebar entry', () => {
  it('inserts po0 immediately after network for existing saved orders', () => {
    const order = mergeSiderOrder(['usage', 'network', 'proxy'])
    expect(order[order.indexOf('network') + 1]).toBe('po0')
    expect(getSiderCardByPath('/po0')).toBe('po0')
  })

  it('respects a user-customized po0 position', () => {
    expect(mergeSiderOrder(['po0', 'network']).slice(0, 2)).toEqual(['po0', 'network'])
  })
})
