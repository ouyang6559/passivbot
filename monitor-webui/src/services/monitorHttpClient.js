/**
 * Monitor HTTP Client
 * Connects to the Passivbot Monitor Relay HTTP endpoints
 */

const DEFAULT_BASE_URL = ''

class MonitorHttpClient {
  constructor(baseUrl = DEFAULT_BASE_URL) {
    this.baseUrl = baseUrl
  }

  async fetchHealth() {
    const res = await fetch(`${this.baseUrl}/health`)
    if (!res.ok) throw new Error(`Health check failed: ${res.status}`)
    return res.json()
  }

  async fetchSnapshot(params = {}) {
    const query = new URLSearchParams(params).toString()
    const url = query ? `${this.baseUrl}/snapshot?${query}` : `${this.baseUrl}/snapshot`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Snapshot fetch failed: ${res.status}`)
    return res.json()
  }

  async fetchPnlStats(params = {}) {
    const query = new URLSearchParams(params).toString()
    const url = query ? `${this.baseUrl}/pnl_stats?${query}` : `${this.baseUrl}/pnl_stats`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`PnL stats fetch failed: ${res.status}`)
    return res.json()
  }
}

export const httpClient = new MonitorHttpClient()
export default MonitorHttpClient
