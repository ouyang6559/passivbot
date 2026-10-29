# 币安 USDT 合约测试环境（Demo 模拟盘）

本目录包含机器人和网页监控面板两项服务。配置边界和完整域名对照见[上级说明](../README.md)。交易密钥、数据和缓存均独立于另一套环境。

## 文件与目录

| 路径 | 用途 |
|---|---|
| `docker-compose.yaml` | 双服务编排，全部中文注释，宿主机相对路径挂载 |
| `.env.example` | 部署变量模板，普通参数已有默认值，密码和授权码留空 |
| `.env` | 本地部署设置，已被版本控制忽略 |
| `api-keys.example.json` | 对应环境的密钥模板，密钥值留空 |
| `api-keys.json` | 用户填写的本地密钥，只读挂载，禁止提交 |
| `configs/pb_xmr.json` | 完整 XMR 双向策略配置，默认账户为 `binance_my_user_01` |
| `custom_endpoints.json` | 对应环境的端点与连接设置 |
| `notify/notify.json` | 邮件通知模板，网页模式下可保存修改 |
| `logs/`、`monitor/`、`caches/` | 机器人运行后生成的持久数据 |

## 准备配置

在本目录执行；已有 `.env` 或密钥文件时直接编辑，避免覆盖。

```bash
# 首次部署时创建本地环境文件。
cp -n .env.example .env
# 首次部署时创建密钥文件，随后填写该环境自己的 key 和 secret。
cp -n api-keys.example.json api-keys.json
# 必须填写 PB_MONITOR_PASSWORD；普通设置按需修改。
vi .env
vi api-keys.json
# 限制本地私有文件的读取权限。
chmod 600 .env api-keys.json
# 预先创建运行目录，面板读取成交缓存的子目录。
mkdir -p logs monitor caches/fill_events
```

交易密钥保存在 `api-keys.json`，不在 `.env` 重复保存。账户键名必须与 `.env` 的 `PB_USER` 一致，同时应保持策略中的 `live.user` 一致；启动时 `PB_USER` 会作为命令行账户参数传入。密钥无默认值，必须自行填写。面板登录密码同样无默认值，不填写时 Compose 直接报错。

示例策略包含完整参数，但不代表适合你的资金和风险承受能力；启动前审查币种、杠杆、仓位及风险设置。

## 离线检查与启动

```bash
# 只解析配置，不启动服务，也不访问交易所账户。
docker compose config --quiet

# 以下命令由部署者在确认环境、密钥和策略后执行，将启动交易机器人。
docker compose pull
docker compose up -d
# 使用服务名查看日志，无需固定容器名称。
docker compose logs -f passivbot
```

默认面板地址为 `http://localhost:8765/dashboard`。从其他机器访问时，在 `.env` 设置 `PB_MONITOR_BIND_IP=0.0.0.0`，并将 `PB_MONITOR_ALLOWED_ORIGIN` 改为浏览器实际访问的协议、主机与端口；只修改端口映射不会自动修改允许来源。容器内部端口始终为 `8765`。

配置检查用 `--quiet`，避免将包含面板密码的展开配置打印到终端或日志。测试与生产必须分别在自己的目录执行命令。

## 环境与通知

本目录固定将合约 REST 重写到 `demo-fapi.binance.com`，客户端辅助现货 REST 重写到 `demo-api.binance.com`。密钥模板中的 `options.enableDemoTrading` 为 `true`；必须使用 Demo 环境创建的密钥。交易所连接的 WebSocket 已关闭，使用 REST 轮询。不要通过删除一行挂载来切换生产，使用独立的 [production-usdt](../production-usdt/README.md) 套件。

默认 `PB_NOTIFY_MODE=web` 允许在已登录的网页中配置通知。邮件模板中的服务器与收件人需要自行修改；未配置邮件授权码时通知处于未配置状态，面板仍可启动并显示配置错误。填写 `.env` 中的 `PB_MONITOR_SMTP_PASSWORD` 后重建面板容器以使新环境变量生效。`file` 模式要求通知文件完整有效，否则面板启动失败；`off` 完全关闭通知。

通知目录可写，支持网页原子保存；监控数据和成交缓存对面板只读，交易密钥不会挂载给面板。
