# Monitor Web UI 接口契约

本文记录原生监控前端（`src/monitor_dashboard_static/`，由 relay 直接托管）所依赖的官方 Monitor Relay 只读接口子集、
消息语义与前端合并规则。上游完整契约见 [monitor.md](./monitor.md)；relay 实现见 `src/monitor_relay.py`，
PnL 计算见 `src/monitor_pnl_stats.py`。

- 审查基线：本分支 `feature/usdc-quote-support` 的 `f25fd1c6f`
- 数据流：`Passivbot Monitor Publisher → Monitor Relay（HTTP/WS）→ monitor_dashboard_static`
- 前端不新增、不修改任何交易侧接口；relay 侧无改动

## 1. 端点依赖

| 端点 | 使用位置 | 参数 | 失败时的前端行为 |
| --- | --- | --- | --- |
| `GET /dashboard` | relay 托管的前端页面 | 无（视图由查询参数决定） | — |
| `GET /dashboard/assets/{name}` | 托管 `dashboard.css`、`dashboard.js` | — | 资源缺失即页面无法渲染 |
| `GET /snapshot` | 首帧、重连成功、`resync_required` 及 3 s 轮询重同步 | 无（聚合全部可见 bot） | 保留上一份状态并展示加载失败提示与重试入口 |
| `GET /ws` | 实时数据面 | 无（聚合订阅） | 指数退避 + 抖动自动重连，界面显示连接状态 |
| `GET /pnl_stats` | bot 详情页 PnL 面板 | `exchange`、`user` | 面板显示"盈亏数据不可用"，不显示零值 |
| `GET /health` | 初次加载及每 15 s | 无 | 单独显示 Relay 可用/不可用；不影响 WebSocket 状态 |

约定：

- 聚合 `GET /snapshot` 返回 `snapshot_bundle`（`ts`、`count`、`active_count`、`stale_count`、`bots[]`）；
  单 bot 时返回单个 `snapshot` 信封。前端两种形态都可消费。
- relay 对 `Host` 头做白名单校验，未授权来源返回 `403 Monitor host is not allowed`，前端按网络错误处理。
- `pnl_stats` 在 relay 侧带短 TTL 缓存（默认 10 s），刷新存在延迟属预期。

## 2. WebSocket 消息契约

连接建立后 relay 依次发送：

1. 每个可见 bot 一条 `snapshot`；
2. 各 bot 最近消息的 `history` 回放（`--ws-replay-limit`，默认 50 行/文件）；
3. 之后为实时 `event`；订阅者队列溢出时发送 `resync_required`。

| 字段 | 出现于 | 说明 |
| --- | --- | --- |
| `type` | 全部 | `snapshot` \| `snapshot_bundle` \| `history` \| `event` \| `resync_required` |
| `exchange` / `user` | 全部 | bot 身份；前端以 `exchange/user` 作为 bot 键 |
| `seq` | `snapshot`、`event` | 每 bot 单调递增；`snapshot` 取 `payload.meta.seq` |
| `ts` | 全部 | 毫秒时间戳；前端用于显示与去重 |
| `relay.status` | `snapshot` | `active` \| `stale` \| `offline`；未知值前端按 `offline` 处理 |
| `payload` | 全部 | `meta`、`health`、`account`、`positions`、`open_orders`、`market`、`trailing`、`forager`、`unstuck` |
| `kind` / `stream` / `symbol` | `event`、`history` | 事件分类字段；`history` 无 `seq` |
| `reason` | `resync_required` | 当前固定为 `subscriber_queue_overflow` |

未知 `type` 一律忽略并记录调试日志，不得导致连接中断。非 JSON 帧同样只记录告警。

## 3. 前端合并与去重规则

实现见 `src/monitor_dashboard_static/dashboard.js`（纯函数导出到 `globalThis.PassivbotMonitor`），并有对应单测：

- **快照守卫**：仅当 `seq` 更大，或 `seq` 相同而 `ts` 不更旧时才接受新快照，避免 HTTP 旧快照覆盖更新的 WS 数据。
- **bundle 合并**：bundle 未包含的 bot，若其 `ts` 晚于 bundle `ts` 则保留（WS 更新过），否则视为已下线剔除。
- **事件去重键**：`ts | kind | seq | stream | symbol`；`history` 无 `seq`，因此必须依赖该组合键去重。
- **迟到事件**：`event.seq <= bot.seq` 直接丢弃。
- **内存上限**：每个 bot 仅保留最近 60 条事件（`MAX_RECENT_EVENTS`）。
- **重同步**：收到 `resync_required` 或重连成功时重新拉取 `/snapshot`，补齐断线期间的变更。

## 4. 缺失数据契约

- 任何展示字段缺失时渲染 `--`，禁止伪造成 `0`、空字符串或上一次的值。
- `pnl_stats` 中 `available: false`（无缓存、旧契约缓存或文件不可读）时展示"盈亏数据不可用"及原因，不展示统计值。
- 累计收益曲线跳过 `cum_net` 缺失的点，不做插值补零。
- `return_rate` 为 `null` 时显示 `--`（baseline 不可得时 relay 也不臆造数值）。
- `summary.trades` / period 和 symbol 行的 `trades` 是已纳入统计的 authoritative fill-event 行数，不是完整开平仓交易轮次；胜率按正/负净 PnL 的成交行计算，零 PnL 成交不计入胜负分母。
- 日/周/月汇总卡片与币种明细取所选粒度中最新的一个 bucket；滚动窗口的汇总使用窗口精确汇总。净盈亏图为累计曲线：日/周/月粒度绘制该粒度全部 bucket 的累计净盈亏 `cum_net`，滚动粒度绘制窗口内逐日累计净盈亏。币种净占比以及多/空占比的分母均为所选 bucket 的总净盈亏；多/空净盈亏按成交记录的 `position_side` 归属，缺失方向不做推断。
- 日/周/月分桶时区由 `PB_PNL_TIMEZONE` 指定 IANA 名称（例如 `Asia/Shanghai`）；未设置或非法时回退 UTC。滚动窗口按绝对时间计算，不受该设置影响。
- 日/周/月和滚动 bucket 行的 `long_profit`/`short_profit` 是该 bucket 内多/空方向净盈亏为正的成交净额之和，`long_loss`/`short_loss` 是净盈亏为负的成交净额之和（保留负号）。它们只是按每笔成交净盈亏的正负拆分，不是按订单类型识别的"止损减仓"：开仓手续费等负净盈亏成交也会进入亏损侧；`missing position_side` 的成交只进入合计，不做方向推断。
- `trailing_{60,90,180,365}d` buckets add `pending_pnl_count`、`synthetic_pnl_count` 和 `unrecognized_pnl_count` for the exact same timestamp window; those rows remain excluded from PnL totals.
- 累计曲线左右端标签分别对应首日和末日累计值；不得把序列极值误标为时间端点值。

## 5. 已知兼容性限制

1. `history` 消息不带 `seq`，只能按组合键去重；若同一毫秒内两个事件的 `kind/stream/symbol` 完全相同，会被视为重复。
2. relay 自身不做认证，仅做 `Host` 白名单校验，安全边界必须由部署层（VPN / 带认证的反向代理 / TLS）提供，见
   [monitor-deployment-security.md](./monitor-deployment-security.md)。
3. `--fill-cache-root` 只接受单一根目录；多账号需共用同一缓存根下的 `{exchange}/{user}` 结构，否则部分账号的 PnL 面板不可用。
4. `/health` 的健康判断只使用顶层 `status: "ok"`；bot presence 由 `/snapshot`/WebSocket 单独呈现。
5. 本文档描述的是前端"已实现的消费方式"，不是对 relay 契约的扩展要求。
