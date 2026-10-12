# Monitor Web UI 部署与安全说明

面向把 `monitor-webui` 部署到服务器并通过手机远程访问的运维场景。只读数据面由官方 Monitor Relay 提供，
本文说明访问控制、反向代理、发布与回滚、以及手机端验收要点。

## 1. 安全边界

- relay 是**只读**服务，且**不自带客户端认证**。只读不等于可以裸奔公网：监控数据包含持仓、交易活动与账户运行信息。
- 生产环境不得把 relay 端口（默认 `8765`）直接暴露到互联网；必须置于 VPN / 私有网络 / 带认证的反向代理之后，并使用 HTTPS。
- `monitor-webui` 前端不持有任何密钥、令牌或账户凭证，全部数据来自只读接口；不得在前端源码、URL 查询参数、日志或浏览器存储中放置凭证。
- 前端保持只读。若未来要增加启停/改配置能力，必须另行设计角色权限、二次确认、审计日志与 CSRF 防护。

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

## 3. 反向代理要点

```nginx
server {
    listen 443 ssl;
    server_name monitor.example.com;

    root /opt/monitor-webui/dist;
    index index.html;

    # SPA 路由回退：/bot/xxx 等前端路由必须回退到 index.html
    location / {
        try_files $uri $uri/ /index.html;
    }

    # WebSocket：必须转发 Upgrade 头，并放宽读超时避免长连接被切断
    location /ws {
        proxy_pass http://127.0.0.1:8765;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location ~ ^/(snapshot|pnl_stats|health)$ {
        proxy_pass http://127.0.0.1:8765;
        proxy_set_header Host $host;
    }
}
```

- 必须保留 `Host` 头，并在 relay 侧用 `--allowed-origin` 放行同一个对外域名，二者要一致（含协议与端口）。
- 认证方案（Basic / OAuth2 Proxy / mTLS / VPN）在代理层实现。若启用应用层登录：
  - 服务端校验会话；Cookie 使用 `HttpOnly` + `Secure` + 合理的 `SameSite`。
  - 会话失效后必须让 WebSocket 无法继续接收数据（在代理层拒绝升级或定期重校验），而不是仅让 HTTP 页面跳转。
  - 错误响应不得输出服务器路径、密钥或完整内部异常。

## 4. 构建、发布与回滚

```bash
cd monitor-webui
npm ci
npm test          # 单元测试
npm run lint
npm run build     # 产物在 dist/
```

- 运行时不依赖任何第三方 CDN（字体使用系统字体栈），可在离线/内网环境部署。
- 发布建议：把 `dist/` 上传到带版本号的目录（如 `/opt/monitor-webui/releases/<commit>`），再用软链
  `/opt/monitor-webui/dist` 切换；回滚即把软链切回上一个版本目录，无需重新构建。
- 容器部署：镜像按 commit 打标签（例如 `passivbot-live-webui:<commit>`）；回滚即把 compose 中的镜像标签改回上一版本并重建。
  仅重建 webui 容器不会影响正在运行的机器人进程。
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
| 手机访问空白页 | SPA 路由未配置 `try_files` 回退；或静态资源路径前缀与部署路径不一致 |

## 6. 手机远程访问验收清单

- [ ] 通过授权网络（VPN / 认证 HTTPS 地址）在手机上打开监控页面并可正常浏览总览与详情。
- [ ] 页面刷新、浏览器返回、Wi-Fi 与蜂窝网络切换后能自动恢复（WS 重连 + 快照重同步）。
- [ ] WebSocket 连接失败时页面明确显示断开状态并提供手动重试，不无限静默加载。
- [ ] 未授权来源无法访问 `/snapshot`、`/pnl_stats`、`/ws`（应为 401/403 或代理层拒绝）。
- [ ] 会话过期后已建立的 WebSocket 不再收到新数据。
- [ ] 桌面端与手机端使用同一套访问策略，不存在"手机地址更宽松"的旁路。