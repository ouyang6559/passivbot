# 币安测试环境（模拟盘）账户设置教程 —— 图文版

本文演示如何用**币安模拟盘**（Demo Trading，<https://demo.binance.com>）的测试账户创建 API Key 并接入 Passivbot。模拟盘使用虚拟资金，接口形态与主网一致，适合部署验证、参数调试和面板体验，**不会动用真实资金**。

> ⚠️ 本教程只适用于测试环境（demo.binance.com）。正式交易请使用主网 API（另行配置），且任何情况下都**不要开启 API 的提现权限**。本文截图中的密钥均已打码（二维码区域同样打码处理）。

---

## 一、进入模拟盘并登录测试账户

浏览器打开 API 管理页（模拟盘内）：

```
https://demo.binance.com/zh-CN/my/settings/api-management
```

未登录时会跳转到币安账户登录页，输入**测试账户**的邮箱和密码：

![登录页](images/binance_demo/01_login_page.png)

> 提示：模拟盘与主网共用同一套账户登录；页头有黄色 **DEMO TRADING** 徽标即为模拟盘环境。如果还没有测试账户，先在 demo.binance.com 首页注册并领取模拟盘资金。

## 二、打开 API 管理

登录后回到「API 管理」页面。这里可以看到：每个账户最多创建 30 个 API Key、右侧的「创建 API」/「删除所有API」按钮、以及已有的 Key 列表：

![API 管理页](images/binance_demo/02_api_management.png)

## 三、创建 API Key（系统生成 / HMAC 类型）

点击右上角 **创建 API**，弹出「选择API密钥类型」：

- **系统生成**（默认选中，右上角有对勾）：使用 HMAC 对称加密，Passivbot 使用的就是这种 ✅
- 自行生成：Ed25519/RSA 非对称方式，Passivbot 暂不使用

保持「系统生成」选中，点 **下一步**：

![选择 API 密钥类型](images/binance_demo/03_create_api_form.png)

在「给API密钥一个标签」输入框填写便于识别的名字（本例 `passivbot-demo`），点 **下一步**：

![填写标签](images/binance_demo/03b_label_input.png)

## 四、权限与密钥（模拟盘直接显示）

模拟盘**没有额外的安全验证步骤**（与主网不同），提交后直接显示密钥结果页。页面会列出：

- **API 密钥**（访问密钥）：显示前几位，可随时点「复制」
- **密钥**（Secret Key私密密钥）：**只在创建时完整显示一次**，立即复制保存（截图里已打码）
- **API 权限**：默认已勾选 ✅允许读取、✅启用现货/杠杆/股票交易、✅允许合约——Passivbot 需要的「读取 + 合约」已经就位
- 模拟盘没有「提现」权限项，无需担心误勾

![密钥生成结果（已打码）](images/binance_demo/05_key_created.png)

![API 权限默认勾选](images/binance_demo/04_permissions.png)

> ⚠️ 密钥结果页左侧的**二维码**包含完整密钥，截图/录屏分享时务必打码。Secret 丢失只能删除该 Key 重建。

## 五、配置到 Passivbot

### 1. 写入密钥文件

在部署机（参见 [部署指南](deployment_guide_zh.md)）编辑 `/opt/passivbot/api-keys.json`：

```json
{
  "binance_demo_01": {
    "exchange": "binance",
    "key": "刚才生成的 API 密钥",
    "secret": "刚才生成的 Secret 密钥",
    "options": { "enableDemoTrading": true }
  }
}
```

`chmod 600` 保护密钥文件。

> **重点：`enableDemoTrading` 必须开启。** ccxt 初始化时会调用现货 `sapi` 拉取币种；Demo 账户在主网现货接口会返回 `-2008 Invalid Api-Key ID`，开启后 ccxt 会跳过这个不兼容调用。

### 2. 把接口指向币安 Demo（模拟盘）

Passivbot 默认连币安主网。创建 `/opt/passivbot/custom_endpoints.json`，把 USDⓈ-M 合约 REST 域名重写到 Demo 环境：

```json
{
  "defaults": {
    "disable_ws": false,
    "rest": {
      "rewrite_domains": {},
      "url_overrides": {},
      "extra_headers": {}
    }
  },
  "exchanges": {
    "binanceusdm": {
      "disable_ws": true,
      "rest": {
        "rewrite_domains": {
          "fapi.binance.com": "demo-fapi.binance.com"
        },
        "url_overrides": {},
        "extra_headers": {}
      }
    }
  }
}
```

要点（**最容易踩坑的地方**）：

- `demo.binance.com` / `demo.binancefuture.com` 只是**网页登录入口**，实际 USDⓈ-M Futures REST API 是 **`demo-fapi.binance.com`**
- **不要**再用 `testnet.binancefuture.com`：那是旧版测试网，Demo 的 API Key 在那边同样会返回 `-2008`
- 重写值只写**域名**（`demo-fapi.binance.com`），不要带 `https://`，否则会拼成 `https://https://...`
- Demo WebSocket 不兼容，必须 `disable_ws: true`，走 REST 轮询

### 3. compose 挂载并重启

在机器人服务的 `volumes` 里加一行（监控服务不用加）：

```yaml
      - ./custom_endpoints.json:/app/configs/custom_endpoints.json:ro
```

然后：

```bash
cd /opt/passivbot && docker compose up -d passivbot
docker logs -f passivbot        # 看到正常拉取账户/行情即成功
```

### 4. 面板验证

打开监控面板总览页，几秒内会出现新 bot 卡片（账户名取自 `PB_USER`）；进入详情页能看到模拟盘的持仓、挂单和权益，即全链路打通。

## 六、官方示例配置怎么选

仓库 `configs/examples/` 自带多个可直接起步的案例配置。新手建议按下面顺序挑一个 closest 的复制成 `/opt/passivbot/configs/pb_live.json` 再微调：

| 示例文件 | 场景 | 说明 |
|---|---|---|
| `fake_live_hsl.json` | **首次部署首选** | fake 模拟交易所，不连任何真实账户，用于验证部署/面板/止损机制 |
| `xmr_long_short.json` | XMR 单币多空 | trailing_martingale 策略，结构简单，容易看懂每个参数 |
| `binance_XMR.json` | 币安 XMR 实盘形态 | 与本文模拟盘场景同构，可作为接入测试网后的起点 |
| `btc_long.json` | BTC 单向做多 | 只开 long 侧，适合只做多的用户 |
| `BTC_ETH_XRP_SOL_ADA_long.json` | 五币多空组合 | 同目录有同名 `.md` **逐参数中文注释版**，强烈建议通读 |
| `hsl_npos1.json` | 20 币 + 权益硬止损 | 演示 HSL（Equity Hard Stop Loss）风险兜底的组合配置 |
| `ema_anchor.json` | SOL 的 ema_anchor 策略 | 展示另一种策略模块的参数形态 |
| `binance_SOLUSDC.json` | USDC 计价账户 | 非 USDT 结算账户（如币安 USDC 子账户）参考 |
| `monitor_notify.json` | 邮件通知配置 | 监控面板邮件提醒的模板（配合 `--notify-mode file`） |

> `BTC_ETH_XRP_SOL_ADA_long.md` 是仓库自带的逐参数注释文档（比例类参数 0.01 = 1%），读一遍胜过所有教程。运行请用 `.json`，带注释的 `.md` 仅作参考。

选型建议：先用 `fake_live_hsl.json` 跑通 → 换本文的模拟盘 Key + `binance_XMR.json` 试交易链路 → 最后替换成你自己的策略参数上正式。

## 七、实战参考：线上 XMR 多空配置（已脱敏）

下面是一台线上服务器**实际在跑**的 XMR 双向（trailing_grid_v7 策略）配置，10 倍杠杆、对冲模式，账户标识已脱敏。完整文件已收录为仓库 `configs/examples/binance_XMR_trailing_grid_v7_live.json`（1014 行，与下文参数一致），复制后只需改 `live.user` 为你自己的标识。

核心 `live` 段：

```json
{
    "live": {
        "approved_coins": { "long": ["XMR"], "short": ["XMR"] },
        "leverage": 10,
        "hedge_mode": true,
        "strategy_kind": "trailing_grid_v7",
        "hsl_signal_mode": "coin",
        "market_orders_allowed": false,
        "time_in_force": "good_till_cancelled",
        "execution_delay_seconds": 2,
        "filter_by_min_effective_cost": true,
        "user": "binance_xmr_demo_01"
    }
}
```

多空两侧的策略参数（`initial_ema_dist` 等比例类参数 0.01 = 1%；完整逐参数见 examples 文件）：

```json
{
    "bot": {
        "long": {
            "strategy": {
                "trailing_grid_v7": {
                    "ema_span_0": 1390,
                    "ema_span_1": 1170,
                    "entry": {
                        "initial_qty_pct": 0.02,
                        "initial_ema_dist": 0.000154,
                        "grid_double_down_factor": 0.291,
                        "grid_spacing_pct": 0.0356,
                        "grid_spacing_volatility_weight": 19.9,
                        "grid_spacing_we_weight": 0.672,
                        "trailing_threshold_pct": 0.0183,
                        "trailing_retracement_pct": 0.0103
                    },
                    "close": {
                        "grid_markup_start": 0.00414,
                        "grid_markup_end": 0.00247,
                        "grid_qty_pct": 0.991,
                        "trailing_grid_ratio": 0.0451,
                        "trailing_qty_pct": 0.208,
                        "trailing_threshold_pct": 0.00861,
                        "trailing_retracement_pct": 0.000335
                    }
                }
            }
        },
        "short": {
            "strategy": {
                "trailing_grid_v7": {
                    "ema_span_0": 1040,
                    "ema_span_1": 230,
                    "entry": {
                        "initial_qty_pct": 0.02,
                        "initial_ema_dist": 0.000258,
                        "grid_double_down_factor": 2.12,
                        "grid_spacing_pct": 0.0151,
                        "grid_spacing_volatility_weight": 137,
                        "grid_spacing_we_weight": 2.28,
                        "trailing_threshold_pct": 0.0271,
                        "trailing_retracement_pct": 0.000127
                    },
                    "close": {
                        "grid_markup_start": 0.00174,
                        "grid_markup_end": 0.0162,
                        "grid_qty_pct": 0.577,
                        "trailing_grid_ratio": 0.322,
                        "trailing_qty_pct": 0.817,
                        "trailing_threshold_pct": 0.0109,
                        "trailing_retracement_pct": 0.00872
                    }
                }
            }
        }
    }
}
```

要点解读（为什么这样配）：

1. **单币 + 10 倍杠杆 + 对冲模式**：XMR 波动适中、流动性好，long/short 两套独立网格互不干扰；`hedge_mode: true` 要求交易所账户开通双向持仓。
2. **EMA 跨度两侧不同**：long 侧 1390/1170 分钟（几何平均约 1277），short 侧 1040/230（约 489）——两侧网格中枢周期完全独立，按各自历史波动特征优化而来，不要照抄成对称。
3. **入场网格**：`grid_double_down_factor` 控制补仓间距放大速度（long 0.291 收敛、short 2.12 发散），`grid_spacing_volatility_weight` 让间距随波动扩张——震荡加仓密、单边加仓疏；首单只用 `initial_qty_pct 0.02`（2% 余额）试探。
4. **离场网格**：long 侧 95% 以上走固定加价网格（`grid_qty_pct 0.991`），追踪占比小；short 侧反过来（`trailing_qty_pct 0.817`），大部分离场量追价——出场的风格两侧也刻意不同。
5. **只挂限价单**：`market_orders_allowed: false` + `time_in_force: good_till_cancelled`，成交靠网格被动撮合，成本可控。
6. **风控**：两侧 HSL（权益硬止损）在此配置中关闭（`hsl.enabled: false`），依赖 unstuck 与钱包敞口上限控风险；新手建议保留 HSL 开启（参考 `hsl_npos1.json`）。
7. 该配置在监控面板的历史成交里可看到 `entry_grid_normal_short` / `close_trailing_long` 等订单类型，与本教程第四节的截图对应。

## 八、常见问题

| 问题 | 说明 |
|---|---|
| 一直报签名/权限错误 | 确认 Key/Secret 复制完整无空格；Secret 只显示一次，拿不准就删掉重建 |
| `-2008 Invalid Api-Key ID` | Demo Key 用错环境：必须指向 `demo-fapi.binance.com` 且开启 `enableDemoTrading`；指向主网或旧版 `testnet.binancefuture.com` 都会报这个错 |
| 报 IP 限制错误 | 创建 API 时若设了 IP 白名单，把部署机公网 IP 加进去 |
| 行情有但下单失败 | 确认权限里有「允许合约」；模拟盘需要先在网页端开通模拟合约账户 |
| 想再开一个测试 bot | 复制一份密钥段（换个名字如 `binance_demo_02`）或用同一 Key 配不同的 `PB_USER` 均可 |
| 转正式 | 删除 `custom_endpoints.json` 的重写（或整个文件），换主网 API Key，其余不变 |
