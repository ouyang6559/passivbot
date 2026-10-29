# 币安 USDT 合约部署示例

提供两套独立部署配置：

| 环境 | 目录 | 默认项目名 | 默认面板地址 |
|---|---|---|---|
| 测试环境（Demo 模拟盘） | [testnet-usdt](testnet-usdt/README.md) | passivbot-demo | http://localhost:8765/dashboard |
| 生产环境（真实交易） | [production-usdt](production-usdt/README.md) | passivbot-production | http://localhost:8766/dashboard |

两套目录各自包含 Compose、中文注释的 `.env.example`、密钥模板、完整 XMR 策略配置、端点配置和通知配置。运行数据分别保存在各自目录，不能共用密钥、监控数据或缓存。修改项目名或端口后仍应保证两套环境互不冲突。

## 配置边界

| 内容 | 配置位置 | 原因 |
|---|---|---|
| 镜像、项目名、账户、配置文件名、面板监听地址与端口、允许来源、时区、登录与通知设置 | `.env` | 部署时需要调整；普通参数都有默认值 |
| 交易所 API 密钥与私钥 | `api-keys.json` | 密钥不设默认值，只读挂载给机器人，面板不接触交易密钥 |
| 币种、杠杆、仓位、网格和风险参数 | `configs/pb_xmr.json` | 属于策略配置，不在 Compose 中重复实现 |
| 交易所域名与 WebSocket 开关 | `custom_endpoints.json` | 测试与生产明确隔离，不提供容易误切换的环境变量开关 |
| 容器内部路径、内部端口、入口命令、挂载权限、重启策略、日志轮转 | `docker-compose.yaml` | 属于稳定的编排结构，不需要每次部署填写 |

`.env` 用于 Compose 插值，不使用 `env_file` 将全部变量灌入两个容器。每个服务只声明自己需要的变量。所有宿主机挂载源为相对路径，容器内部路径使用固定绝对路径。不设置 `container_name`，由项目名隔离服务。面板可先于机器人启动，默认只允许本机访问。

`docker-compose.live.yml` 是独立的本地构建最小示例，不属于上述双服务部署套件。

## 域名对照

这里配置的是 USDT 计价的 USDⓈ-M 合约，不是现货交易策略或币本位合约。

| 服务 | 测试环境（Demo） | 生产环境 |
|---|---|---|
| 网页入口 | https://demo.binance.com / https://demo.binancefuture.com | https://www.binance.com |
| USDⓈ-M 合约 REST | https://demo-fapi.binance.com | https://fapi.binance.com |
| USDⓈ-M 合约 WebSocket 行情流 | wss://demo-fstream.binance.com | wss://fstream.binance.com |
| 现货 REST（客户端辅助接口） | https://demo-api.binance.com | https://api.binance.com |

合约测试端点以[币安官方接口总览](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/general-info)为准。生产行情流见[官方 WebSocket 文档](https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/ws-streams/public)。现货 Demo 地址参见[币安官方现货模拟交易说明](https://github.com/binance/binance-spot-api-docs/blob/master/demo-mode/general-info_CN.md)。

测试套件保留项目已有的 REST 轮询方案，禁用交易所连接的 WebSocket；列出官方域名不代表已启用该连接。生产套件保留客户端默认连接方式。不要混用旧版 `testnet.binancefuture.com` 与当前 Demo 密钥。WebSocket 的具体路由由客户端负责，不能只替换域名后假定协议兼容。
