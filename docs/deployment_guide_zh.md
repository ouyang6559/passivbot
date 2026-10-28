# Passivbot 定制版部署指南（小白向）+ 控制面板使用教程

本文面向第一次接触 Passivbot 的用户，从零开始：准备服务器 → 部署多账户实盘机器人 → 打开网页控制面板 → 配置邮件提醒。全部命令可直接复制执行。

本定制版相对官方 Passivbot 的主要增强：

- **多账户监控面板**：一个网页同时管理任意数量的机器人（多交易所/多子账户自动发现）
- **PnL 统计**：日/周/月/滚动窗口盈亏、收益曲线、按币种排名
- **历史成交**：每笔成交明细，盈利绿色/亏损红色，大额（|净盈亏| > 2）自动高亮
- **邮件通知**：价格波动 / 未实现盈亏变动 / 止损（HSL）触发，网页上直接配置
- **面板多账户登录**、**品牌自定义**（logo/名称）、**容器启停控制**、**选币器** 等

> 镜像：Docker Hub `ouyang6559/passivbot-live`（下文统一使用）。源码分支：`feature/usdc-quote-support`。

---

## 一、准备服务器

1. 一台 Linux 服务器（推荐 Ubuntu 22.04+，2 核 4G 内存起步；机器人和监控面板都很轻量）。
2. 安全组/防火墙放行 SSH（22）和面板端口（默认 `8765`，只建议绑定本机或加 HTTPS 反代后暴露）。
3. 以 root 登录服务器。

安装 Docker 和 Docker Compose 插件（国内服务器可先用官方脚本，慢的话换镜像源）：

```bash
curl -fsSL https://get.docker.com | sh
sudo systemctl enable --now docker
docker compose version   # 能打印版本号即可
```

## 二、建立目录结构

```bash
mkdir -p /opt/passivbot/{configs,configs_bot2,monitor,logs,caches/fill_events,notify}
cd /opt/passivbot
```

每个机器人实例一份配置目录（`configs`、`configs_bot2`……），共用同一个 `monitor/`、`logs/`、`caches/`。

## 三、交易所账户密钥

创建 `api-keys.json`（每个机器人实例一份，或共用一份）：

```bash
cp configs/examples/api-keys.production.json /opt/passivbot/api-keys.json
vi /opt/passivbot/api-keys.json    # 填入真实 key/secret
chmod 600 /opt/passivbot/api-keys.json
```

文件内容（**顶层键名必须与机器人配置里的 `live.user` 完全一致**，字段是 `exchange/key/secret`）：

```json
{
  "binance_prod_01": {
    "exchange": "binance",
    "key": "你的APIKEY",
    "secret": "你的SECRET"
  }
}
```

**api-keys.json 放在哪里（路径速查）**：

| 部署方式 | 路径 | 说明 |
|---|---|---|
| Docker Compose（本文） | 宿主机 `/opt/passivbot/api-keys.json` | compose 里 `PB_API_KEYS_PATH: /data/api-keys.json` + 挂载 `./api-keys.json:/data/api-keys.json:ro`，容器入口自动链接到程序目录（`container/entrypoint.sh`） |
| 裸 Python 运行 | 工作目录下 `./api-keys.json` | 即代码默认值，也可用 `--api-keys-path` 指定 |
| 容器免文件方式 | 环境变量 `PB_EXCHANGE` / `PB_API_KEY` / `PB_API_SECRET` | 入口脚本自动渲染（密钥会进 `docker inspect`，不如文件方式安全） |

注意事项：

- 该文件是**严格 JSON**：只认双引号、不能有尾逗号；Windows 下务必存成 **UTF-8 无 BOM**（记事本默认的"UTF-8 with BOM"会导致启动报 JSON 解码错误）。
- API Key 只需要开通"读取+交易"，**不要**开通提币权限。测试阶段建议先用交易所的模拟盘/测试网 Key（测试网版模板与流程见 [币安模拟盘教程](binance_demo_api_setup_zh.md)）。
- **币安 Demo（模拟盘）重点**：该 Key 必须同时设置 `"options": {"enableDemoTrading": true}`，并把合约 REST 重写到 `demo-fapi.binance.com`。`demo.binance.com` / `demo.binancefuture.com` 只是网页入口；旧版 `testnet.binancefuture.com` 不认 Demo Key，会报 `-2008 Invalid Api-Key ID`。
- 上生产前检查 `custom_endpoints.json`：若存在 `fapi.binance.com → demo-fapi.binance.com`（或旧版 `testnet.binancefuture.com`）的测试环境重写，必须删除，否则连的是模拟盘。

## 四、机器人配置文件

从仓库模板复制一份起步配置（模板在源码 `configs/examples/` 下，例如 `btc_long.json`、`binance_XMR.json`、`fake_live_hsl.json`）。放到 `/opt/passivbot/configs/pb_live.json`。

一个最小骨架（完整参数见 `docs/config.bot.md`）：

```json
{
  "config_version": "8.6.0",
  "bot": {
    "long": { "enabled": false },
    "short": {
      "enabled": true,
      "strategy": {
        "trailing_grid_v7": {
          "ema_span_0": 200.0,
          "ema_span_1": 100.0,
          "entry": { "initial_ema_dist": 0.001 }
        }
      }
    }
  },
  "live": { "approved_coins": ["XMR"] }
}
```

> **强烈建议**：第一次先用 `fake` 交易所（配置 `fake_live_hsl.json`）在本机跑通全流程，确认面板、通知都正常后再换真实密钥。

## 五、docker-compose.yml（多机器人 + 监控面板）

保存为 `/opt/passivbot/docker-compose.yml`。这是一个"两台机器人 + 一个面板"的模板，照抄后按注释改：

```yaml
services:
  passivbot:
    image: ouyang6559/passivbot-live:latest
    container_name: passivbot
    restart: unless-stopped
    environment:
      PB_USER: binance_my_user_01            # 机器人标识，随便起，用于面板区分
      PB_CONFIG_PATH: /data/configs/pb_live.json
      PB_API_KEYS_PATH: /data/api-keys.json
      PB_LOG_DIR: /data/logs
      PB_MONITOR_ENABLED: "true"             # 写监控数据，面板靠它
      PB_MONITOR_ROOT: /data/monitor
      PB_FILL_CACHE_ROOT: /app/caches/fill_events
      PB_DEFAULT_QUOTE: USDT                 # 计价货币：USDT 或 USDC
    volumes:
      - ./configs:/data/configs:ro
      - ./api-keys.json:/data/api-keys.json:ro
      - ./logs:/data/logs
      - ./monitor:/data/monitor
      - ./caches/fill_events:/app/caches/fill_events

  passivbot-2:
    image: ouyang6559/passivbot-live:latest
    container_name: passivbot-2
    restart: unless-stopped
    environment:
      PB_USER: binance_my_user_02
      PB_CONFIG_PATH: /data/configs/pb_live.json
      PB_API_KEYS_PATH: /data/api-keys.json
      PB_LOG_DIR: /data/logs
      PB_MONITOR_ENABLED: "true"
      PB_MONITOR_ROOT: /data/monitor
      PB_FILL_CACHE_ROOT: /app/caches/fill_events
      PB_DEFAULT_QUOTE: USDT
    volumes:
      - ./configs_bot2:/data/configs:ro
      - ./api-keys.json:/data/api-keys.json:ro
      - ./logs:/data/logs
      - ./monitor:/data/monitor
      - ./caches/fill_events:/app/caches/fill_events

  monitor:
    image: ouyang6559/passivbot-live:latest
    container_name: passivbot-monitor
    restart: unless-stopped
    depends_on: [passivbot, passivbot-2]
    entrypoint: ["python", "-m", "tools.monitor_relay"]
    command:
      - "--host"
      - "0.0.0.0"
      - "--port"
      - "8765"
      - "--monitor-root"
      - "/data/monitor"
      - "--fill-cache-root"
      - "/data/caches/fill_events"
      - "--allowed-origin"
      - "http://你的服务器IP:8765"            # ★ 改成你的服务器IP或域名
      - "--notify-config"
      - "/data/notify/notify.json"
      - "--notify-mode"
      - "web"                                 # 邮件通知：off=禁用 / file=仅配置文件 / web=网页可改
    environment:
      PB_PNL_TIMEZONE: Asia/Shanghai          # 盈亏按本地时区切日
      PB_MONITOR_USERNAME: admin              # 面板登录账户
      PB_MONITOR_PASSWORD: 改成你的强密码
    volumes:
      - ./monitor:/data/monitor:ro
      - ./caches/fill_events:/data/caches/fill_events:ro
      - ./notify/notify.json:/data/notify/notify.json
    ports:
      - "8765:8765"
```

要点：

- 面板登录**必须**设置（公网服务器不设密码等于裸奔）；`--notify-mode web` 下保存邮件设置/发测试邮件都要求已登录。
- 想给同事开独立账户：见下文"面板多账户"。
- 面板只读挂载监控目录，机器人不暴露任何端口，全机只有 8765 一个端口。

## 六、启动与验证

```bash
cd /opt/passivbot
docker compose pull          # 拉取镜像
docker compose up -d         # 启动全部服务
docker compose ps            # 三个容器都应是 Up 状态
docker logs -f passivbot-monitor   # 看到 "serving ... port=8765" 即面板就绪
```

浏览器打开 `http://你的服务器IP:8765/dashboard`，用上面设置的用户名密码登录。

## 七、邮件通知（可选，推荐）

`web` 模式下无需手写配置文件，登录面板 → 右上角 **Settings** → **邮件通知**，填入：

1. SMTP 服务器（QQ 邮箱：`smtp.qq.com`，端口 `465`，加密 `SSL`）
2. SMTP 用户名（你的 QQ 邮箱）和**授权码**（QQ 邮箱网页版 → 设置 → 账户 → 开启 SMTP 服务 → 生成授权码；不是 QQ 密码）
3. 收件人（多个用逗号分隔）
4. 勾选需要的规则并设阈值：
   - **价格波动**：窗口内涨跌幅 ≥ N%（可只报涨/跌）
   - **未实现盈亏**：持仓浮盈较基线增加 ≥ N 计价币（默认只报盈利增加）
   - **止损（HSL）**：保护性止损触发与恢复
5. 点 **保存** → 点 **发送测试邮件**，收到邮件即配置成功。

行为说明：每条规则有独立冷却时间 + 全局每小时上限（默认 30 封）防轰炸；面板会显示已发/失败/限流计数；SMTP 密码不会回传浏览器。

## 八、面板使用教程

### 8.1 登录页

打开 `/dashboard`，输入用户名密码。勾选 **记住我（30 天）** 可一个月免登录。左上角 logo、名称、浏览器标签页标题都可以自定义（服务器环境变量 `PB_MONITOR_BRAND_NAME` / `PB_MONITOR_BRAND_MARK` / `PB_MONITOR_BRAND_LOGO`，改后 `docker compose up -d monitor` 生效）。右上角可切换 **中文/English**。

### 8.2 总览页（Dashboard）

- 每个机器人一张卡片：交易所/账户名、权益、持仓数、盈亏、状态灯（绿=活跃、黄=数据变旧、灰=离线）
- 顶部搜索框可以按**账户名或币种**搜机器人；状态筛选只看活跃/离线
- **点击任意卡片**进入该机器人的详情页

### 8.3 详情页（每个机器人）

从上到下：

1. **指标区**：权益、余额、运行时长、循环耗时、HSL 状态等
2. **持仓（Positions）**：每笔持仓的方向/数量/价格/未实现盈亏/钱包敞口
3. **挂单（Orders）**：当前挂单价格与数量
4. **PnL 统计**：
   - 周期切换：日/周/月/近60天/90天/180天/年
   - 汇总卡：毛利、手续费、净利、胜率
   - 累计净利曲线（收益走势）
   - 按币种排名：净利、多空拆分、手续费占比、胜率
   - 收益率 = 累计净利 / 当前权益（非初始本金口径）
5. **历史成交（Recent Fills）**：
   - 每笔成交：时间、币种、买卖方向/多空、订单类型、数量、价格、毛盈亏、手续费、净盈亏
   - **绿=盈利、红=亏损**；|净盈亏| 超过 2（计价币）的行自动加底色高亮，一眼看到大额盈亏
   - 顶部显示缓存覆盖的时间范围
6. **市场总览（Market Overview）**：机器人关注的所有币种最新价、**EMA 区间**（入场参考带）、是否可交易、审批状态
7. **价格 Ticks / Trailing / Forager / Unstuck**：网格追踪、寻币器、解套状态
8. **近期事件（Recent Events）**：下单/撤单/止损等事件流
9. 右上角 **切换机器人** 下拉框可以直接跳到另一个账户，无需返回总览

### 8.4 设置页（Settings）

- **语言**：中文/英文切换
- **选币器**：接入 CoinMarketCap 按市值搜索币种做参考（需服务器设 `PB_CMC_API_KEY`）
- **本机容器控制**：直接在网页上启动/停止 compose 管理的机器人容器（需显式开启 `PB_MONITOR_DOCKER_CONTROL=1`）
- **邮件通知**：见第七节；`file` 模式下此处只读（+测试邮件按钮），`web` 模式下可编辑保存

### 8.5 终端 TUI（可选）

不想开浏览器时，可在任意装了 Python 的机器上：

```bash
passivbot tool monitor-tui --relay-url http://你的服务器IP:8765 \
  --exchange binance --user binance_my_user_01
```

## 九、面板多账户（给同事开号）

面板支持独立登录账户（密码加盐哈希存储，重置某人密码不影响其他人）：

```bash
docker run --rm -it -v /opt/passivbot/monitor-auth:/data/auth \
  -e PB_MONITOR_USERS_FILE=/data/auth/users.json \
  --entrypoint python ouyang6559/passivbot-live:latest \
  -m tools.monitor_users set colleague      # 交互式输入两遍密码
```

然后在 monitor 服务的 `environment` 加 `PB_MONITOR_USERS_FILE: /data/monitor-auth/users.json`，
`volumes` 加 `- ./monitor-auth/users.json:/data/monitor-auth/users.json:ro`，`docker compose up -d monitor` 生效。
删除账户把 `set` 换成 `delete`。所有账户权限相同（都能看全部机器人）。

## 十、日常运维

```bash
cd /opt/passivbot
docker compose logs -f passivbot          # 看机器人日志
docker compose restart passivbot          # 重启某台机器人
docker compose pull && docker compose up -d   # 升级到最新镜像
```

- **升级**：镜像用 `latest` 时 `pull` + `up -d` 即完成；想锁版本就把 compose 里的 tag 改成具体日期版本（如 `8.2.1-custom-20261025`）。
- **回滚**：把 tag 改回上一个日期版本再 `up -d`。
- **日切时区**：`PB_PNL_TIMEZONE` 不设默认 UTC，国内用户建议 `Asia/Shanghai`。
- **机器人重启后会自动从交易所恢复状态**，本地监控缓存丢失不影响交易。

## 十一、常见问题

| 现象 | 处理 |
|---|---|
| 打开面板显示 "Monitor host is not allowed" | compose 里 `--allowed-origin` 没写对，改成实际访问的 `http://IP:端口` 或域名 |
| 登录一直 403 | 浏览器地址栏的 host 必须和 `--allowed-origin` 完全一致（含端口） |
| 面板能看到机器人但 PnL/历史成交是空 | 正常：成交缓存从机器人运行起累积，跑一段时间后自然有数据 |
| 测试邮件失败 | 检查授权码（不是邮箱密码）、端口 465/587 与加密方式是否匹配；面板会显示失败计数 |
| 忘记面板密码 | 改 compose 里 `PB_MONITOR_PASSWORD` 后 `docker compose up -d monitor`；多账户模式用 `monitor-users set 用户名` 重置 |
| 想暂时关掉邮件通知 | 通知设置页不动，把 compose 的 `--notify-mode` 改成 `off` 重启 monitor 即可 |

---

更多细节：监控面板 [`docs/monitor.md`](monitor.md) · 机器人配置 [`docs/config.bot.md`](config.bot.md) · 止损机制 [`docs/equity_hard_stop_loss.md`](equity_hard_stop_loss.md) · 容器部署 [`docs/container_deployment.md`](container_deployment.md)
