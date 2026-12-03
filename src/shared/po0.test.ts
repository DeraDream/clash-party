import { describe, expect, it } from 'vitest'
import { isPo0Token, normalizePo0Settings, samePo0C24 } from './po0'

describe('po0 settings', () => {
  it('rejects invalid and duplicate tokens and clamps intervals', () => {
    expect(isPo0Token('pgnfw_valid')).toBe(true)
    for (const invalid of ['pgnfw_', 'pgnfw_a@2', 'pgnfw_a,b', 'pgnfw_a b', 'invalid']) {
      expect(isPo0Token(invalid)).toBe(false)
    }
    expect(
      normalizePo0Settings({
        enable: true,
        pollSeconds: -1,
        tokens: [
          { token: 'pgnfw_valid', name: 'first' },
          { token: 'pgnfw_valid', name: 'second' },
          { token: 'invalid', name: 'ignored' }
        ]
      })
    ).toEqual({
      enable: true,
      pollSeconds: 1,
      tokens: [{ token: 'pgnfw_valid', name: 'first', enabled: true }]
    })
    expect(
      normalizePo0Settings({ tokens: [{ token: 'pgnfw_off', name: 'off', enabled: false }] }).tokens
    ).toEqual([{ token: 'pgnfw_off', name: 'off', enabled: false }])
  })

  it('compares server /24 entries to the current exit', () => {
    expect(samePo0C24('203.0.113.0/24', '203.0.113.42')).toBe(true)
    expect(samePo0C24('203.0.113.42', '203.0.113.42')).toBe(true)
    expect(samePo0C24('203.0.113.42', '203.0.113.43')).toBe(false)
    expect(samePo0C24('203.0.112.0/24', '203.0.113.42')).toBe(false)
    expect(samePo0C24('bad/24', 'bad.1.2.3')).toBe(false)
    expect(samePo0C24('bad', 'bad')).toBe(false)
  })
})
