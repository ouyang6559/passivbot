# 从币安 Demo 模拟盘升级到主网实盘（小白版）

> **风险提示**：切到主网后使用的是真实资金。请先确认 Demo 已稳定运行、策略行为符合预期，再用独立子账户和小额资金验证。本文只讲配置切换，不构成收益承诺。

适用镜像：`ouyang6559/passivbot-live:8.2.1-custom-20261028`、`latest` 或你自己固定的版本 tag。

## 1. 入门 / 小白文档清单

先按顺序看，前四篇是核心，后几篇按需查阅。

| 文档 | 用途 | 适合谁 |
|---|---|---|
| [小白版快速上手.md](../container/小白版快速上手.md) | 从零用 Docker 启动机器人：改密钥、起容器、看日志、常见报错 | 第一次部署 |
| [deployment_guide_zh.md](deployment_guide_zh.md) | 小白向部署指南 + 控制面板使用教程 | 部署与日常运维 |
| [binance_demo_api_setup_zh.md](binance_demo_api_setup_zh.md) | 币安 Demo 账户、API Key、`demo-fapi` 端点与 `-2008` 排查 | 申请 Demo Key、连模拟盘 |
| [testnet-usdt/README.md](../container/examples/testnet-usdt/README.md) | 一键部署套件（XMR + 监控 + 相对路径挂载） | 想直接套模板 |
| [installation.md](installation.md) | 源码安装、Python/Rust 扩展构建 | 不用 Docker、想改代码 |
| [container_deployment.md](container_deployment.md) | 容器运行契约、环境变量、挂载与启动方式 | 需要理解容器细节 |
| [live.md](live.md) | `passivbot live` 的运行参数、endpoint 覆盖规则 | 实盘参数进阶 |
| [troubleshooting.md](troubleshooting.md) | 通用故障排查 | 启动/运行异常 |
| [monitor-deployment-security.md](monitor-deployment-security.md) | 监控面板部署与访问安全 | 暴露公网面板前 |
| [passivbot_v8_参数依赖关系与入门.md](../reports/passivbot_v8_参数依赖关系与入门.md) | v8 参数依赖关系入门 | 调参前补基础 |
| [index.md](index.md) | 文档总索引 | 查找其它主题 |

## 2. 升级前检查

- Demo 已稳定运行，日志没有反复重启、鉴权错误或下单失败。
- 主网账户已开通 **USDⓈ-M Futures**，并确认使用 USDT 计价。
- 已检查 `leverage`、`total_wallet_exposure_limit`、HSL/风险参数，知道最大可能亏损。
- 已备份服务器上的 `api-keys.json`、`docker-compose.yaml`、`configs/pb_xmr.json`。
- 建议使用**独立子账户**，只放少量资金，不开提币权限。

## 3. 创建主网 API Key

在 `binance.com` → API 管理创建 HMAC Key，而不是 Demo 页面：

1. 勾选“读取”和“合约交易”，**不要**勾选提币；
2. 设置 IP 白名单为部署机公网 IP；
3. 保存 Key 和 Secret（Secret 只显示一次）。

主网 Key 与 Demo Key 不通用，环境用错会报 `-2008 Invalid Api-Key ID`。

## 4. 替换 api-keys.json

把现有 Demo 账号条目改成主网 Key，并**删除** `enableDemoTrading`：

```json
{
  "binance_my_user_01": {
    "exchange": "binance",
    "quote": "USDT",
    "key": "主网 API Key",
    "secret": "主网 API Secret",
    "options": {}
  }
}
```

要点：

- 顶层键名必须与 compose 的 `PB_USER`、配置里的 `live.user` 一致；
- `enableDemoTrading` 只属于 Demo 环境，主网不要保留；
- 文件权限保持 `chmod 600 api-keys.json`，不要提交到 git。

## 5. 移除 Demo 端点重写

只要还保留 Demo 的 endpoint 覆盖，主网 Key 也会被送到 Demo 接口，表现为鉴权失败或账户不存在。

1. 编辑 `docker-compose.yaml`，删除这一行挂载：

```yaml
- ./custom_endpoints.json:/app/configs/custom_endpoints.json:ro
```

2. 重命名或删除宿主机上的 `custom_endpoints.json`，避免它被自动发现：

```bash
mv custom_endpoints.json custom_endpoints.json.demo.bak
```

3. 如果配置里显式设置了 `live.custom_endpoints_path`，改回 `null`。

验证：

```bash
docker compose config | grep -i custom_endpoints   # 应无输出
```

启动后日志里不应再出现 `Custom endpoint override active`。

## 6. 检查配置与镜像

- `configs/pb_xmr.json` 的 `live.user` 与 Key 名一致；
- `quote` 为 `USDT`，`approved_coins` 与主网实际合约一致；
- 生产环境建议固定镜像 tag 或 digest，不要依赖浮动的 `latest`；
- 修改监控面板密码 `PB_MONITOR_PASSWORD`，不要把 8765 直接暴露公网；
- 确认宿主机时间同步正常（签名错误 `-1022` 常见于时钟漂移）。

## 7. 重启并验证

```bash
docker compose down
docker compose up -d --pull never passivbot
docker compose logs -f passivbot
```

逐项确认：

1. 没有 `AuthenticationError`、`-2008`、`-2015`；
2. 日志没有 endpoint override；
3. 能读到主网余额；
4. forager 正常选中交易对；
5. 杠杆、保证金模式符合预期。

首次启动建议先保持最小仓位，观察第一轮下单和撤单，不要直接无人值守。

## 8. 小额验证与风控

- 先用一个币种、最低杠杆、最小 `total_wallet_exposure_limit` 跑通；
- 如需把仓位基数压到很小，可设置 `balance_override`，确认生效后再逐步放开；
- 验证 HSL/熔断、重启恢复、手动平仓后的行为；
- 确认面板显示的余额、仓位、PnL 与交易所一致。

## 9. 回滚到 Demo

1. 恢复 `api-keys.json`、`docker-compose.yaml`、配置备份；
2. 恢复 `custom_endpoints.json` 和 compose 挂载；
3. 重新加入 `"options": {"enableDemoTrading": true}`；
4. `docker compose up -d --force-recreate passivbot`，确认日志回到 `demo-fapi.binance.com`。

## 10. 常见错误对照

| 现象 | 原因 | 处理 |
|---|---|---|
| `-2008 Invalid Api-Key ID` | Key 与环境不匹配，或仍指向 Demo 端点 | 主网 Key 必须移除 endpoint 重写；Demo Key 必须用 `demo-fapi.binance.com` + `enableDemoTrading` |
| `-2015 Invalid API-key, IP, or permissions` | IP 白名单、合约权限或 Key 类型不对 | 检查白名单、Futures 权限、是否用了现货 Key |
| `-1022 Signature for this request is not valid` | 主机时间漂移或 Secret 错误 | 同步 NTP，重新复制 Secret |
| 日志仍有 `Custom endpoint override active` | `custom_endpoints.json` 仍被挂载/自动发现 | 删除挂载和文件，或把 `custom_endpoints_path` 设为 `null` |
| 鉴权正常但不下单 | 余额不足、最小名义价值、杠杆/选币过滤 | 查 forager、最小下单量和配置上限 |

## 11. 安全清单

- API Key 只开“读取 + 合约交易”，永远不开提币；
- 密钥文件权限 600，不提交 git、不贴到聊天/工单；
- 监控面板改强密码，尽量只在内网或加反向代理鉴权；
- 主网先小额，确认回滚路径可用后再扩大资金。
