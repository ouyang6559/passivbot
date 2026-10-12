import { relayStatusOf } from '../utils/status'

const SEARCHABLE_FIELDS = ['positions', 'open_orders', 'market', 'trailing', 'forager', 'unstuck']

export function botMatchesSearch(bot, query) {
  const normalizedQuery = String(query || '').trim().toLocaleLowerCase()
  if (!normalizedQuery) return true

  const payload = bot?.payload || {}
  const meta = payload.meta || {}
  const searchableValues = [bot?.key, meta.exchange, meta.user]

  for (const field of SEARCHABLE_FIELDS) {
    const data = payload[field]
    if (data && typeof data === 'object') searchableValues.push(...Object.keys(data))
  }

  return searchableValues.some((value) =>
    String(value ?? '').toLocaleLowerCase().includes(normalizedQuery)
  )
}

export function filterBots(bots, query, statusFilter = 'all') {
  return bots.filter((bot) => {
    const status = relayStatusOf(bot.relay?.status)
    return botMatchesSearch(bot, query) && (statusFilter === 'all' || status === statusFilter)
  })
}

export function countBotsByStatus(bots) {
  return bots.reduce((counts, bot) => {
    counts[relayStatusOf(bot.relay?.status)] += 1
    return counts
  }, { all: bots.length, active: 0, stale: 0, offline: 0 })
}
