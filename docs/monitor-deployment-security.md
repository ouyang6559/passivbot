# Monitor Web UI 部署与安全说明

面向把 Monitor 前端通过手机远程访问的运维场景。前端是 relay 直接托管的原生静态资源
（`src/monitor_dashboard_static/`，无构建步骤），只读数据面由官方 Monitor Relay 提供，
本文说明访问控制、反向代理、发布与回滚、以及手机端验收要点。

## 1. 安全边界

- relay 的监控数据接口提供持仓、交易活动与账户运行信息。可选登录支持单账号环境变量或 `PB_MONITOR_USERS_FILE` 多账号密码文件；未配置时仍允许匿名访问。多账号登录共用全部监控功能，不提供角色或租户隔离。配置方式见 [monitor.md](monitor.md#multiple-dashboard-logins)。
- 生产环境不得把 relay 端口（默认 `8765`）直接暴露到互联网；必须置于 VPN / 私有网络 / 带认证的反向代理之后，并使用 HTTPS。
- 前端不持有任何密钥、令牌或账户凭证，全部数据来自只读接口；不得在前端源码、URL 查询参数、日志或浏览器存储中放置凭证。
- 容器启停是默认关闭的独立功能，启用后所有登录账号都能操作允许列表内的容器；不能把普通登录账号当成只读角色。启停请求保留同源检查。多账号登录本身不新增配置修改或交易所操作能力。

## 2. Relay 侧配置

```bash
passivbot tool monitor-relay \
  --monitor-root monitor \
  --fill-cache-root caches/fill_events \
  --host 127.0.0.1 --port 8765 \
  --allowed-origin https://monitor.example.com
```

- **`--allowed-origin` 必须配置**：relay 校验 `Host` 头是否属于允许的 origin（默认仅 `127.0.0.1/localhost/[::1]` 及其端口）。
  经反向代理访问时若未追加对外域名，所有请求都会返回 `403 Monitor host is not allowed`。该校验同时用于防御 DNS rebinding，且不信任
  `X-Forwarded-*` 头。
- relay 默认只监听 `127.0.0.1`；保持默认，由反向代理对外提供服务。确需监听 `0.0.0.0` 时，必须配合防火墙仅放行代理来源。
- `--fill-cache-root` 只接受单一根目录，多账号共用一个缓存根（每个账号位于 `{exchange}/{user}` 子目录）才能同时提供 PnL 统计。
- 前端静态资源与数据接口同源：`/dashboard`（HTML）、`/dashboard/assets/dashboard.css`、`/dashboard/assets/dashboard.js`
  由 relay 自身返回，无需额外的静态站点或 CDN。

## 3. 反向代理要点

反向代理只需把整个路径转发到 relay；因为前端是单路径托管、路由走查询参数，**不需要 SPA 回退**，也不再有独立的静态根目录。

```nginx
server {
    listen 443 ssl;
    server_name monitor.example.com;

    location / {
        proxy_pass http://127.0.0.1:8765;
        proxy_http_version 1.1;
        # WebSocket 升级：/ws 必须转发 Upgrade 头，并放宽读超时避免长连接被切断
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

- 必须保留 `Host` 头，并在 relay 侧用 `--allowed-origin` 放行同一个对外域名，二者要一致（含协议与端口）。
- 认证方案（Basic / OAuth2 Proxy / mTLS / VPN）在代理层实现。若启用应用层登录：
  - 服务端校验会话；Cookie 使用 `HttpOnly` + `Secure` + 合理的 `SameSite`。
  - 会话失效后必须让 WebSocket 无法继续接收数据（在代理层拒绝升级或定期重校验），而不是仅让 HTTP 页面跳转。
  - 错误响应不得输出服务器路径、密钥或完整内部异常。

## 4. 发布与回滚

前端**没有构建步骤**：源码即产物（`src/monitor_dashboard_static/` 三个文件直接由 relay 托管）。

- 发布即更新代码并重启 relay 进程（或重建承载 relay 的容器）；改动只影响只读监控面，不影响正在运行的机器人进程。
- 容器部署：镜像按 commit 打标签（例如 `passivbot-live:<commit>`）；回滚即把 compose 中的镜像标签改回上一版本并重建。
- 升级前确认 relay 端点契约未变（见 [monitor-api-contract.md](./monitor-api-contract.md)）；若上游 relay 消息格式有破坏性变更，
  先回滚前端版本，再评估适配。

## 5. 故障排查

| 现象 | 排查方向 |
| --- | --- |
| 页面 403 `Monitor host is not allowed` | relay 未加 `--allowed-origin`，或与代理配置的域名/端口不一致 |
| 页面能开但一直"重新连接中" | WS 升级失败：检查 `/ws` 的 `Upgrade`/`Connection` 头与读超时；确认代理未终止长连接 |
| 频繁出现重连后重新加载数据 | 手机网络切换或代理超时；relay 队列溢出会下发 `resync_required`，前端会自动重拉快照，属预期恢复路径 |
| 卡片显示"数据陈旧" | relay 处于 `stale` 或长时间无更新；确认机器人进程与 monitor publisher 仍在写快照 |
| PnL 面板显示"数据不可用" | 该账号无 fill-events 缓存、缓存为旧契约或 `--fill-cache-root` 未覆盖到该账号目录 |
| 手机访问空白页 | `/dashboard/assets/dashboard.js` 或 `dashboard.css` 未加载；确认 relay 已重启并包含该资源文件 |

## 6. 手机远程访问验收清单

- [ ] 通过授权网络（VPN / 认证 HTTPS 地址）在手机上打开监控页面并可正常浏览总览与详情。
- [ ] 页面刷新、浏览器返回、Wi-Fi 与蜂窝网络切换后能自动恢复（WS 重连 + 快照重同步）。
- [ ] WebSocket 连接失败时页面明确显示断开状态并提供手动重试，不无限静默加载。
- [ ] 未授权来源无法访问 `/dashboard`、`/snapshot`、`/pnl_stats`、`/ws`（应为 401/403 或代理层拒绝）。
- [ ] 会话过期后已建立的 WebSocket 不再收到新数据。
- [ ] 桌面端与手机端使用同一套访问策略，不存在"手机地址更宽松"的旁路。
