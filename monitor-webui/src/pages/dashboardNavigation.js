const VALID_STATUSES = new Set(['all', 'active', 'stale', 'offline'])

export function readDashboardFilters(searchParams) {
  const requestedStatus = searchParams.get('status') || 'all'
  return {
    searchTerm: searchParams.get('q') || '',
    statusFilter: VALID_STATUSES.has(requestedStatus) ? requestedStatus : 'all',
  }
}

export function writeDashboardFilters(searchParams, { searchTerm, statusFilter }) {
  const next = new URLSearchParams(searchParams)
  if (searchTerm) next.set('q', searchTerm)
  else next.delete('q')
  if (statusFilter && statusFilter !== 'all') next.set('status', statusFilter)
  else next.delete('status')
  return next
}

export function dashboardReturnTarget(locationState) {
  const from = locationState?.from
  if (!from?.pathname) return '/'
  return `${from.pathname}${from.search || ''}${from.hash || ''}`
}
