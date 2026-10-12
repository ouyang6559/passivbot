import { describe, expect, it } from 'vitest'
import { botDetailPath } from './botDetailNavigation'

describe('bot detail navigation', () => {
  it('encodes the composite exchange/user key as one route segment', () => {
    expect(botDetailPath('binance/alice')).toBe('/bot/binance%2Falice')
  })
})
