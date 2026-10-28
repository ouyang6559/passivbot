# 币安 Demo（模拟盘，USDT）Passivbot 一键部署套件

本目录是一套**开箱即用**的币安 Demo 模拟盘部署模板：一台机器人（XMR，USDT 计价，trailing_grid_v7 双向网格）+ 一个监控面板，全部使用相对路径挂载。完整教程见 `docs/binance_demo_api_setup_zh.md`（Demo API Key 申请）与 `docs/deployment_guide_zh.md`（通用部署指南）。

> **重点：Demo ≠ 旧版测试网。** `demo.binance.com` / `demo.binancefuture.com` 只是网页入口，USDⓈ-M Futures REST API 是 `demo-fapi.binance.com`。Demo Key 若指向主网或旧版 `testnet.binancefuture.com`，会报 `-2008 Invalid Api-Key ID`。

## 目录内容

| 文件 | 作用 |
|---|---|
| `docker-compose.yaml` | 双服务编排（机器人 + 面板），相对路径挂载 |
| `api-keys.example.json` | 密钥模板（已启用 `enableDemoTrading`，填完真实值后另存为 api-keys.json，勿提交） |
| `custom_endpoints.json` | Demo 端点重写：`fapi.binance.com → demo-fapi.binance.com`，并禁用 WebSocket |
| `configs/pb_xmr.json` | 完整机器人配置（1014 行实盘参数，`live.user` 已对齐 `binance_my_user_01`） |
| `notify/notify.json` | 邮件通知模板（面板 web 模式下可直接改） |

## 部署步骤

```bash
# 1. 进入本目录
cd container/examples/testnet-usdt

# 2. 生成密钥文件并填入 Demo Key（从 demo.binance.com / demo.binancefuture.com 的 API 管理创建，见教程）
cp api-keys.example.json api-keys.json
vi api-keys.json

# 3. 设置面板登录密码（编辑 monitor 服务的 PB_MONITOR_PASSWORD）

# 4. 按你的实际访问地址修改 monitor 的 --allowed-origin（当前为内网示例 192.168.0.38）

# 5. 启动
docker compose pull
docker compose up -d
docker logs -f passivbot        # 看到 exchangeInfo 加载成功、无 ERROR 即正常
```

浏览器打开 `http://<你的IP>:8765/dashboard`，用面板账户登录即可看到 XMR 机器人。

## Demo 环境三个必查项

1. `custom_endpoints.json` 重写目标是 `demo-fapi.binance.com`，且值只写域名、不带 `https://`；
2. `api-keys.json` 中该 Key 的 `options.enableDemoTrading` 为 `true`（否则 ccxt 会调用主网现货 `sapi`，初始化报 `-2008`）；
3. 机器人服务已挂载 `custom_endpoints.json`，且 `live.custom_endpoints_path` 保持 `null`（自动发现 `configs/custom_endpoints.json`）。

## 上生产前必改（三件套）

1. `api-keys.json`：换主网 Key，并删除 `enableDemoTrading`（或设为 `false`）；
2. 删除 compose 中 `custom_endpoints.json` 的挂载行（或清空其 `rewrite_domains`）——否则连的还是 Demo 模拟盘；
3. 确认 `configs/pb_xmr.json` 的 `live.user` 与 compose 的 `PB_USER`、api-keys.json 顶层键名三者一致。

## 安全提醒

- Demo API Key 也请勿提交到 git（本目录 `.gitignore` 生效范围内的 `api-keys.json` 不会被提交）；
- API Key 权限只开"读取 + 合约交易"，任何环境都不要开提现；
- Demo 账户余额即为仓位计算基数（本套件配置未设 `balance_override`）。
