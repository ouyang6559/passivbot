import { describe, expect, it } from 'vitest'
import {
  dashboardReturnTarget,
  readDashboardFilters,
  writeDashboardFilters,
} from './dashboardNavigation'

describe('dashboard navigation state', () => {
  it('reads and writes search and status filters in the URL', () => {
    const params = new URLSearchParams('q=BTC%2FUSDT&status=stale&source=bookmark')
    expect(readDashboardFilters(params)).toEqual({ searchTerm: 'BTC/USDT', statusFilter: 'stale' })

    const updated = writeDashboardFilters(params, { searchTerm: '', statusFilter: 'all' })
    expect(updated.toString()).toBe('source=bookmark')
  })

  it('falls back to all statuses for invalid URL values', () => {
    expect(readDashboardFilters(new URLSearchParams('status=unknown'))).toEqual({
      searchTerm: '',
      statusFilter: 'all',
    })
  })

  it('returns to the complete dashboard location saved by the bot card', () => {
    expect(dashboardReturnTarget({
      from: { pathname: '/', search: '?q=BTC%2FUSDT&status=stale', hash: '#bots' },
    })).toBe('/?q=BTC%2FUSDT&status=stale#bots')
    expect(dashboardReturnTarget(undefined)).toBe('/')
  })
})
