import { describe, expect, it } from 'vitest'
import { botMatchesSearch, countBotsByStatus, filterBots } from './dashboardFilters'

const bots = [
  {
    key: 'binance/alice',
    relay: { status: 'active' },
    payload: {
      meta: { exchange: 'binance', user: 'alice' },
      positions: { 'BTC/USDT': { long: { size: 1 } } },
      market: { 'ETH/USDT': {} },
    },
  },
  {
    key: 'bybit/bob',
    relay: { status: 'mystery' },
    payload: { meta: { exchange: 'bybit', user: 'bob' }, positions: {} },
  },
]

describe('dashboard bot search and filters', () => {
  it('matches exchange, user, and symbols from monitor payloads', () => {
    expect(botMatchesSearch(bots[0], 'BINANCE')).toBe(true)
    expect(botMatchesSearch(bots[0], 'alice')).toBe(true)
    expect(botMatchesSearch(bots[0], 'BTC/USDT')).toBe(true)
    expect(botMatchesSearch(bots[0], 'ETH/USDT')).toBe(true)
    expect(botMatchesSearch(bots[0], 'SOL/USDT')).toBe(false)
  })

  it('maps unknown relay states to offline in filtering and counts', () => {
    expect(filterBots(bots, '', 'offline').map((bot) => bot.key)).toEqual(['bybit/bob'])
    expect(countBotsByStatus(bots)).toEqual({ all: 2, active: 1, stale: 0, offline: 1 })
  })
})
