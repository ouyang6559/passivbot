import { afterEach, describe, expect, it, vi } from 'vitest'
import MonitorHttpClient from './monitorHttpClient'

function mockFetch(response) {
  const fetchMock = vi.fn(async () => ({
    ok: response.ok ?? true,
    status: response.status ?? 200,
    json: async () => response.body,
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('MonitorHttpClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fetchSnapshot 解析 snapshot_bundle', async () => {
    const bundle = { type: 'snapshot_bundle', ts: 1000, count: 2, bots: [{ exchange: 'binance', user: 'alice' }] }
    const fetchMock = mockFetch({ body: bundle })
    const client = new MonitorHttpClient()

    await expect(client.fetchSnapshot()).resolves.toEqual(bundle)
    expect(fetchMock).toHaveBeenCalledWith('/snapshot')
  })

  it('fetchSnapshot 携带查询参数', async () => {
    const fetchMock = mockFetch({ body: { bots: [] } })
    await new MonitorHttpClient().fetchSnapshot({ funded_only: true })
    expect(fetchMock).toHaveBeenCalledWith('/snapshot?funded_only=true')
  })

  it('HTTP 状态异常时抛出错误而不是返回伪数据', async () => {
    mockFetch({ ok: false, status: 503, body: null })
    await expect(new MonitorHttpClient().fetchSnapshot()).rejects.toThrow('503')
  })

  it('fetchHealth 与 fetchPnlStats 命中对应端点', async () => {
    const fetchMock = mockFetch({ body: { status: 'ok' } })
    const client = new MonitorHttpClient()
    await client.fetchHealth()
    await client.fetchPnlStats({ window: '60d' })
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/health')
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/pnl_stats?window=60d')
  })

  it('支持自定义 baseUrl', async () => {
    const fetchMock = mockFetch({ body: {} })
    await new MonitorHttpClient('http://127.0.0.1:8765').fetchHealth()
    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:8765/health')
  })
})