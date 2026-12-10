# Passivbot 参数完整解读：组合含义与 ETH / SOL 实例

> 适用 schema：`v8.6.0`
> 本文回答的核心问题不是“某个参数是什么意思”，而是：**同一组参数在不同取值组合下，策略行为会变成什么**。
> 示例取自三份真实配置：
> - [ETH_recommended.json](../configs/local/recommended/ETH_recommended.json)
> - [SOL_recommended.json](../configs/local/recommended/SOL_recommended.json)
> - [eth_usdc_default_long.json](../configs/private/eth_usdc_default_long.json)
>
> 文中所有公式与语义以 `docs/configuration.md`、`docs/config.bot.md`、`docs/risk_management.md` 为准；Rust 是订单行为的唯一真源。

---

## 0. 先建立三层心智模型

Passivbot 的参数不是平铺的，而是按“决策顺序”分层。理解参数组合，先记住这条链路：

```text
live（执行层：杠杆、模式、下单、账户级闸门）
  └─ forager（选币：在多个候选里选谁占用仓位槽）
       └─ risk（预算：这个方向能开几个仓、总暴露多少、单仓上限多少）
            ├─ entry_cooldown（什么时候允许再加一单）
            └─ entry（在什么价格、什么数量、加几次）
                 └─ close（在什么价格、分几片止盈）
                      └─ unstuck（被套后如何割肉换空间）
                           └─ exposure enforcers（超限后如何强制减仓）
                                └─ HSL（账户级熔断，最后一道闸门）
```

关键含义：

- **后面的层只能在前面的层允许的范围内动作**。例如 `n_positions=1` 时，forager 的排名几乎无意义；`TWEL=0` 时，entry/close 参数全部失效。
- **同一参数在不同层里的“方向”不同**。入场阈值越大＝越难开仓；出场阈值越大＝越难止盈；解套阈值越大＝越晚割肉。
- **组合优先于单参数**。例如 `close.retracement_base_pct=0` 且 `close.threshold_we_weight=0` 时，`close.qty_pct` 直接失去意义，因为退化为“一次性全平”。

---

## 1. 关键派生量：所有组合都绕不开这 6 个数

| 符号 | 公式 | 含义 |
|---|---|---|
| `base_wel` | `total_wallet_exposure_limit / n_positions` | 单仓基础暴露上限（live 固定分母） |
| `effective_excess` | `min(max(0, we_excess_allowance_pct), max(0, TWEL/base_wel - 1))` | 允许“借用”空槽的额外空间，永远封顶 |
| `wel_allowed` | `base_wel * (1 + effective_excess)` | 单仓实际可用暴露上限 |
| `we_ratio` | `wallet_exposure / wel_allowed` | 当前仓位占自身上限的比例 |
| `wallet_exposure` | `abs(size) * entry_price * c_mult / balance` | 仓位的名义暴露 / 未杠杆余额 |
| `TWEL` | `total_wallet_exposure_limit` | 该方向总暴露上限 |

### 1.1 为什么 `n_positions` 和 `TWEL` 必须一起读

- `n_positions` 不是“最多开几个仓”这么简单，它是**单仓预算的分母**。
- 当 `n_positions=1` 时：`base_wel = TWEL`。
- 当 `n_positions=7`、`TWEL=1.5` 时：`base_wel = 0.2143`，即单仓最多 21.4% 余额，即使只交易一个币。

`eth_usdc_default_long.json` 正是后者：`n_positions=7`、`TWEL=1.5`、`we_excess_allowance_pct=0.37`。

```text
base_wel        = 1.5 / 7            = 0.2143
excess 上限     = 1.5 / 0.2143 - 1   = 6.0
effective_excess= min(0.37, 6.0)     = 0.37
wel_allowed     = 0.2143 * 1.37      = 0.2936
```

含义：**即使 live 只批准了 ETH 一个币，单币最多也只能用到约 29.4% 的余额**。剩下 70% 的预算在等“永远不会来的其它币”。这是“多槽模板套在单币上”的典型组合，资本利用率偏低是设计结果，不是 bug。

而 `SOL_recommended.json` 是 `n_positions=1`、`TWEL=1`：

```text
base_wel = 1 / 1 = 1.0
excess 上限 = max(0, 1/1 - 1) = 0      ← 无论 excess 写多大都是 0
wel_allowed = 1.0
```

含义：**单仓可以打满 100% 余额，但“借用空槽”的机制被结构性关闭**。这是单币集中型配置的典型组合。

> 记忆点：`we_excess_allowance_pct` 只有在 `TWEL / base_wel - 1 > 0`（即 `n_positions > 1`）时才有实际意义。

### 1.2 回测里的 WEL 还有第三种算法

`backtest.dynamic_wel_by_tradability` 会改变 `base_wel` 的分母：

- `true`（默认）：`base_wel = TWEL / min(n_positions, n_tradable_max)`，`n_tradable_max` 是历史上出现过的可交易币种峰值数。
- `false`：与 live 相同，`base_wel = TWEL / n_positions`。

后果：

- 单币回测通常得到 `WEL = TWEL`（分母被压到 1），**回测结果比多币实盘更激进**。
- 多币组合回测里，`n_tradable_max` 可能大于 `n_positions`，WEL 会被压缩。
- 因此：**在单币上优化出的 `initial_qty_pct`、`TWEL`，搬到多币组合必须重新标定**。

---

## 2. `bot.<side>.risk`：仓位预算与暴露约束

### 2.1 参数清单

| 参数 | 作用 | 关键取值含义 |
|---|---|---|
| `n_positions` | 该方向最多持仓槽数，同时是 WEL 分母 | `0`=关闭该方向；`1`=单仓集中；`>1`=分散/稀释 |
| `total_wallet_exposure_limit` | 该方向总暴露上限（未杠杆余额的倍数） | `0`=该方向不开新仓；`0.5`=保守；`1.0`=满仓；`>1`=加杠杆暴露 |
| `we_excess_allowance_pct` | 单仓可借用未使用槽位的比例 | `0`=硬上限；`>0` 且 `n_positions>1`=允许单仓扩张 |
| `position_exposure_enforcer_enabled` | 是否启用单仓超限裁剪 | `false`=关闭；`true`=按阈值裁剪 |
| `position_exposure_enforcer_threshold` | 单仓裁剪线（相对 `wel_allowed`） | `<1`=持续削；`1`=硬顶；`>1`=留缓冲 |
| `total_exposure_enforcer_enabled` | 是否启用同方向组合超限修复 | `false`=只靠入场闸门；`true`=超限后主动减仓 |
| `total_exposure_enforcer_threshold` | 组合修复线（相对 TWEL） | `<1`=提前削；`1`=严格；`>1`=允许短期越界 |
| `total_exposure_enforcer_policy` | 修复时的候选范围 | `reduce_overweight`=只削超配仓；`reduce_portfolio`=任意可管理仓 |
| `total_exposure_entry_gate_enabled` | 是否在入场时就用 TWEL 封顶 | `true`=不允许越过 TWEL；`false`=允许 excess 推高总暴露 |

### 2.2 组合 -> 行为

| 组合 | 行为含义 |
|---|---|
| `n_positions=0` | 该方向完全停用，后面的 entry/close 全部不执行 |
| `n_positions=1` + `TWEL=1` | 单币满仓型，excess 自动失效，回撤集中 |
| `n_positions=7` + 只批准 1 个币 | 预算被 7 等分，单币最多约 1/7 余额，资本闲置 |
| `TWEL=0` + `n_positions>0` | 该方向没有预算，等价于只保留模板不交易（推荐版 ETH 空头即此组合） |
| `we_excess_allowance_pct=0` | 单仓严格不超过 `base_wel`，最保守 |
| `we_excess_allowance_pct>0` + `n_positions>1` | 单仓可借用空槽，先开的仓更容易打满 |
| `we_excess_allowance_pct>0` + `n_positions=1` | 上限为 0，写了也无效 |
| `position_exposure_enforcer_threshold=0.95` + 激进入场 | 策略化“削仓回收”：打到 95% 就被削回，再补仓 |
| `position_exposure_enforcer_threshold=1.05` | 允许 5% 越界，减少频繁交易 |
| `total_exposure_enforcer_policy=reduce_overweight` | 只削“超过单槽目标”的仓，组合修复更温和 |
| `total_exposure_enforcer_policy=reduce_portfolio` | 可削任意可管理仓，去杠杆更彻底 |
| `total_exposure_entry_gate_enabled=true` | 入场阶段就挡住，不让总暴露越过 `TWEL * threshold` |

### 2.3 ETH / SOL 实例

| 配置 | `n_positions` | `TWEL` | `excess` | 实际 `wel_allowed` | 含义 |
|---|---:|---:|---:|---:|---|
| ETH default（多头） | 7 | 1.5 | 0.37 | 0.2936 | 多槽模板，单币只用约 29% |
| ETH recommended（多头） | 1 | 1 | 1.64 | 1.0 | 单币集中，excess 被上限吃掉 |
| ETH recommended（空头） | 1 | 0 | 0 | 0 | 空头关闭 |
| SOL recommended（多头） | 1 | 1 | 1.64 | 1.0 | 单币集中，满仓上限 |

---

## 3. `strategy.trailing_martingale.entry`：入场组合

### 3.1 参数清单

| 参数 | 作用 | 方向性 |
|---|---|---|
| `ema_span_0` / `ema_span_1` | 价格 EMA 带宽（分钟），另加 `sqrt(span0*span1)` 形成三条带 | 越大越慢、越平滑 |
| `entry.ema_gate_mode` | EMA 门控范围：`disabled` / `initial` / `all` / `reentry` | 固定值，不参与优化 |
| `entry.initial_ema_dist` | 首次入场相对 EMA 带的偏移 | 正=更耐心；负=更急 |
| `entry.initial_qty_pct` | 首次入场占 `balance * wel_allowed` 的比例 | 越大首仓越重 |
| `entry.double_down_factor` | 下一单数量 = 上一单成交数量 × 该系数 | `<1` 递减；`=1` 等量；`>1` 递增 |
| `entry.threshold_base_pct` | 再入场基础间距 | 越大越难加仓 |
| `entry.threshold_we_weight` | 间距随 `we_ratio` 的调整（乘法） | 正=越满越难加；负=越满越易加 |
| `entry.threshold_volatility_1h_weight` / `_1m_weight` | 间距随波动率放大（乘法） | 正=高波动拉宽 |
| `entry.retracement_base_pct` | 反弹确认幅度 | `<=0`=被动限价；`>0`=先触发再等回撤 |
| `entry.retracement_we_weight` / `_volatility_*_weight` | 回撤确认随暴露/波动放大 | 正=确认要求更严 |

核心公式：

```text
entry_threshold_multiplier = max(1, 1 + vol_1h*w_1h + vol_1m*w_1m + we_ratio*w_we)
effective_entry_threshold  = threshold_base_pct * entry_threshold_multiplier

entry_retracement_multiplier = max(1, 1 + vol_1h*w_1h + vol_1m*w_1m + we_ratio*w_we)
effective_entry_retracement  = max(0, retracement_base_pct) * entry_retracement_multiplier

long  next_entry_price  ≈ pos_price * (1 - effective_entry_threshold)
short next_entry_price  ≈ pos_price * (1 + effective_entry_threshold)
next_entry_qty          = last_fill_qty * double_down_factor
```

### 3.2 组合 -> 行为（最重要的表之一）

| 组合 | 行为含义 |
|---|---|
| `retracement_base_pct<=0` + `entry_cooldown=0` | 一次性挂出完整 DCA 限价阶梯（被动限价） |
| `retracement_base_pct<=0` + `entry_cooldown>0` | 每次冷却结束只允许加一单，阶梯被“时间切片” |
| `retracement_base_pct>0` | 先跌够 `threshold`，再反弹 `retracement` 才入场（追踪确认） |
| `threshold_base_pct<=0` | 阈值条件视为“已满足”，只剩回撤/EMA 逻辑 |
| `threshold_we_weight>0` | 仓位越重，加仓间距越宽（自动降速） |
| `threshold_we_weight<0` | 仓位越重，加仓越密（容易堆量） |
| `threshold_volatility_*_weight>0` | 高波动时自动拉宽间距（防插针） |
| `double_down_factor<1` | 金字塔递减加仓，总暴露增长收敛 |
| `double_down_factor=1` | 等量加仓，线性堆量 |
| `double_down_factor>1` | 马丁递增，回撤与爆仓风险陡增 |
| `initial_ema_dist>0` | 首仓要等价格回到 EMA 带之外，更耐心 |
| `initial_ema_dist<0` | 首仓允许在 EMA 带内成交，更积极 |
| `ema_gate_mode=disabled` | 首仓直接挂 best bid/ask，不依赖 EMA |
| `ema_gate_mode=initial` | 只门控首仓，再入场不受 EMA 限制 |
| `ema_gate_mode=all` | 首仓、部分首仓、再入场全部受 EMA 带约束 |
| `ema_gate_mode=reentry` | 只约束再入场 |

> `ema_span_0` 与 `ema_span_1` 谁大谁小不影响结果：带由三个 EMA 的 `min/max` 构成。但 span 的绝对大小决定“多慢”，是趋势/震荡取向的主开关。

### 3.3 ETH / SOL 实例

| 参数 | ETH default（多仓 DCA） | ETH recommended（单币） | SOL recommended（单币） | 含义差异 |
|---|---:|---:|---:|---|
| `ema_span_0/1` | 790 / 1080 | 770 / 210 | 770 / 210 | default 更慢、更趋势化；推荐版一长一短，带更宽 |
| `initial_ema_dist` | +0.0028 | -0.015 | -0.0105 | default 等回撤到带外才开；推荐版更急 |
| `initial_qty_pct` | 0.0081 | 0.0313 | 0.0261 | default 首仓极轻（配合 7 槽）；SOL 因波动更大而首仓更轻 |
| `double_down_factor` | 0.94 | 0.74 | 0.74 | default 接近等量；推荐版明显递减 |
| `threshold_base_pct` | 0.019 | 0.0256 | 0.037 | SOL 波动最大 -> 间距最宽 |
| `threshold_we_weight` | 1.007 | 0.135 | 0.135 | default 越满越难加，防堆量 |
| `threshold_volatility_1h_weight` | 4.58 | 2.4 | 2.4 | 都让高波动自动拉宽 |
| `retracement_base_pct` | 0.0008 > 0 | 0 | 0 | default 是追踪确认入场；推荐版是被动限价阶梯 |
| `entry_cooldown` | 24.1 分钟 | 0 | 0 | default 每 24 分钟最多一单；推荐版可同时挂阶梯 |

读法示例：

- ETH default 的 `threshold_base_pct=0.019` + `threshold_we_weight=1.007` 表示：**基础间距 1.9%，仓位越满间距越宽**，再叠加 24 分钟冷却和 0.94 递减，形成“慢慢铺、铺不满”的多层 DCA。
- SOL recommended 的 `threshold_base_pct=0.037` + `retracement=0` + `cooldown=0` 表示：**每跌 3.7% 挂一单，多单可同时存在**，是典型的宽间距被动网格，适配 SOL 的高波动。

---

## 4. `strategy.trailing_martingale.close`：出场组合

### 4.1 参数清单

| 参数 | 作用 | 方向性 |
|---|---|---|
| `close.qty_pct` | 每片止盈占“当前仓位”的比例 | 只在递归阶梯里有效 |
| `close.threshold_base_pct` | 基础止盈距离 | 正=盈利；`<=0`=保本/负 markup |
| `close.threshold_we_weight` | 止盈距离随暴露的**加法**调整 | 负=越满越急着平；正=越满越不急着平 |
| `close.threshold_volatility_1h/1m_weight` | 止盈距离随波动率**加法**调整 | 正=高波动拉远 |
| `close.retracement_base_pct` | 回撤确认幅度 | `<=0`=被动限价；`>0`=追踪止盈 |
| `close.retracement_volatility_1h/1m_weight` | 回撤确认随波动放大（乘法） | 正=高波动要求更大回撤 |

核心公式（注意：**出场阈值是加法，入场阈值是乘法**）：

```text
close_threshold = threshold_base_pct
                + we_ratio * threshold_we_weight
                + vol_1h * threshold_volatility_1h_weight
                + vol_1m * threshold_volatility_1m_weight

close_retracement = max(0, retracement_base_pct)
                  * max(1, 1 + vol_1h*w_1h + vol_1m*w_1m)
```

### 4.2 组合 -> 行为

| 组合 | 行为含义 |
|---|---|
| `retracement_base_pct<=0` + `threshold_we_weight==0` | 递归价格全部相同，退化为**一次性全平**，`qty_pct` 无意义 |
| `retracement_base_pct<=0` + `threshold_we_weight!=0` | 随每次模拟成交重算 `we_ratio`，形成**递减止盈阶梯** |
| `retracement_base_pct>0` | 先到阈值，再等回撤确认，**追踪止盈** |
| `threshold_base_pct>0` | 常规盈利止盈 |
| `threshold_base_pct<=0` | 允许保本/负 markup 平仓，常用于高暴露减压 |
| `threshold_we_weight<0` | 仓位越重，越接近保本甚至亏损也平（主动降险） |
| `threshold_we_weight>0` | 仓位越重，止盈反而越远（多头会形成下行阶梯） |
| `threshold_volatility_*_weight>0` | 高波动时止盈更远，避免被正常波动扫出 |
| `qty_pct` 小（如 0.1） | 多片薄切，成交平滑但手续费更高 |
| `qty_pct` 大（如 0.84） | 少片厚切，成交集中 |

### 4.3 ETH / SOL 实例

| 参数 | ETH default | ETH recommended | SOL recommended | 含义 |
|---|---:|---:|---:|---|
| `close.qty_pct` | 0.84 | 0.1 | 0.1 | default 厚切；推荐版薄切 |
| `close.threshold_base_pct` | **-0.0027** | 0.0047 | 0.0067 | default 允许负 markup；SOL 止盈最远 |
| `close.threshold_we_weight` | -0.0001 | -0.004 | -0.004 | 都是“越满越急”，推荐版更明显 |
| `close.threshold_volatility_1h_weight` | 0.48 | 1.0 | 1.0 | 高波动拉远止盈 |
| `close.threshold_volatility_1m_weight` | 3.22 | 0 | 0 | default 还叠加 1 分钟波动 |
| `close.retracement_base_pct` | 0.0005 > 0 | 0 | 0 | default 追踪止盈；推荐版被动止盈 |

读法示例：

- ETH default：`-0.0027 + (-0.0001)*we_ratio + 0.48*vol_1h + 3.22*vol_1m`，再叠加 0.05% 回撤确认。含义是**“基础允许小亏，但波动率会把它抬回盈利区，且要等回撤才成交”**的追踪止盈，配合 84% 厚切快速降险。
- SOL recommended：`0.0067 + (-0.004)*we_ratio + 1.0*vol_1h`，`retracement=0`。含义是**“基础 0.67% 止盈，高波动自动拉远，被动限价成交”**，10% 薄切。

---

## 5. `bot.<side>.unstuck`：解套组合

### 5.1 参数清单

| 参数 | 作用 | 方向性 |
|---|---|---|
| `enabled` | 是否允许自动解套（割肉换空间） | `false`=只等反弹，不实现亏损 |
| `threshold` | 资格线：`wallet_exposure / wel_allowed > threshold` | 越大越晚割 |
| `close_pct` | 每片解套按 `balance * wel_allowed` 计算的比例 | 越大每刀越深 |
| `loss_allowance_pct` | 已实现亏损预算，× TWEL | 越小越快用完预算 |
| `ema_span_0/1` | 解套独立的 EMA 带 | 决定“反弹到哪算到位” |
| `ema_dist` | 解套触发相对 EMA 带的偏移 | 长仓负值=更低门槛；接近 `-1`=几乎常开 |
| `ema_gating_enabled` | 是否要求价格回到 EMA 带附近 | `false`=不看反弹，满足暴露即可割 |

核心公式：

```text
eligible  : wallet_exposure / wel_allowed > threshold      （严格大于）
close_qty : balance * wel_allowed * close_pct / (close_price * c_mult)
loss_floor: balance_peak * (1 - loss_allowance_pct * TWEL)
remaining : max(0, balance - loss_floor)
```

### 5.2 组合 -> 行为

| 组合 | 行为含义 |
|---|---|
| `enabled=false` | 永不实现亏损；深度被套时只能等价格回归，资金可能长期占用 |
| `enabled=true` + `threshold` 高（如 0.95） | 几乎打满才割，容易在 0.98 附近滞留 |
| `enabled=true` + `threshold` 低（如 0.72） | 提前减仓，减少滞留，但可能过早割在低点 |
| `close_pct` 小（0.5%~1%） | 多次小刀，成交频繁、手续费高 |
| `close_pct` 大（2%~4%） | 少次大刀，单次实现亏损更大 |
| `loss_allowance_pct` 小（0.005） | 亏损预算很小，割几刀就被冻结 |
| `ema_gating_enabled=true` + `ema_dist` 负 | 必须等到价格接近 EMA 带才割，避免割在下跌途中 |
| `ema_gating_enabled=false` | 只看暴露，不等反弹，解套更激进 |
| `ema_dist` 接近 `-0.99`（长仓） | 几乎任何时候都满足 EMA 条件，等于常开 |

### 5.3 ETH / SOL 实例

| 参数 | ETH default | ETH recommended | SOL recommended | 含义 |
|---|---:|---:|---:|---|
| `enabled` | true | true | true | 都启用 |
| `threshold` | 0.466 | 0.833 | 0.833 | default 更早割（约 47% 上限）；推荐版更晚（83%） |
| `close_pct` | 0.041 | 0.00936 | 0.00936 | default 每刀 4.1%，大刀；推荐版 0.94%，小刀 |
| `loss_allowance_pct` | 0.0052 | 0.00523 | 0.00523 | 预算都约 0.52% × TWEL |
| `ema_dist` | -0.0269 | -0.064 | -0.064 | 推荐版要求更明显的反弹 |
| `ema_span_0/1` | 790/1080 | 770/210 | 770/210 | 与入场带一致/独立 |

> ETH 历史成交分析（`docs/针对性配置文件调参数.md`）给出一条重要组合结论：**已实现亏损几乎全部来自 unstuck**。因此 `unstuck.threshold`、`close_pct`、`loss_allowance_pct` 三者是“亏损侧”真正值得调的面，而 `close` 的止盈参数主要影响利润侧。

---

## 6. `bot.<side>.hsl`：账户级熔断

### 6.1 参数清单

| 参数 | 作用 | 关键取值 |
|---|---|---|
| `enabled` | 是否启用权益回撤熔断 | `false`=不熔断 |
| `red_threshold` | RED 触发阈值（回撤分数严格大于） | 0.15=回撤 15% 触发 |
| `ema_span_minutes` | 回撤信号 EMA 平滑跨度 | 越小越敏感 |
| `cooldown_minutes_after_red` | 平仓后冷却时长 | 2160=36 小时；0=不等待 |
| `restart_after_red_policy` | 冷却后是否允许自动重启 | `always` / `never` |
| `panic_close_order_type` | 熔断平仓订单类型 | `limit` / `market` |
| `scale_budget_with_excess_allowance` | coin 模式下预算是否乘 excess | 默认 `false` |

```text
smoothed = EMA(raw_drawdown, span=ema_span_minutes)
score    = min(raw_drawdown[last], smoothed[last])
RED      = score > red_threshold
```

### 6.2 组合 -> 行为

| 组合 | 行为含义 |
|---|---|
| `enabled=false` | 只有 unstuck/执行器，账户级无最后防线 |
| `enabled=true` + `red_threshold=0.15` | 回撤 15% 触发，常见防御档 |
| `red_threshold` 很小（0.05） | 极敏感，容易在正常波动中误触 |
| `ema_span_minutes` 小 | 信号更抖，熔断更早 |
| `cooldown=0` + `restart=always` | 平完即可重开，熔断只做瞬时刹车 |
| `cooldown=2160` + `restart=always` | 强制休息 36 小时，给市场降温 |
| `restart=never` | 在本回看窗口内不再自动重启，需人工介入 |
| `panic_close_order_type=market` | 确保成交，但滑点成本高 |
| `panic_close_order_type=limit` | 控制成本，但极端行情可能不成交 |
| `live.hsl_signal_mode=coin` | 每币每方向独立熔断，最细粒度 |
| `hsl_signal_mode=pside` | 整个方向共用一个熔断 |
| `hsl_signal_mode=unified` | 全账户一个熔断，需要显式 `bot.hsl` |

### 6.3 ETH / SOL 实例

| 配置 | 多头 HSL | 空头 HSL | 组合含义 |
|---|---|---|---|
| ETH default | `enabled=false`，`red=0.15`，`cooldown=2160`，`restart=always` | 同左 | 模板保留、实际关闭；只靠 unstuck |
| ETH recommended | `enabled=false` | `enabled=true`，`red=0.15`，`cooldown=1440`，`panic=market` | 只给空头加熔断，因空头尾部风险更大 |
| SOL recommended | `enabled=false` | `enabled=true`，同 ETH | 同上 |

> 样例里的 `restart_after_red_policy="threshold"` 属于旧版取值；按 `v8.6.0` 启用中的 HSL 必须显式迁移为 `always` 或 `never`，否则加载会报迁移错误。上线前先跑 `passivbot tool migrate-hsl`。

---

## 7. `bot.<side>.forager`：选币组合

### 7.1 参数清单

| 参数 | 作用 | 方向性 |
|---|---|---|
| `score_weights.volume` | 成交量得分权重 | 高=偏好流动性 |
| `score_weights.volatility` | 波动率得分权重 | 高=偏好高波动币 |
| `score_weights.ema_readiness` | 距首次入场阈值的接近度 | 高=偏好“马上能开”的币 |
| `score_weights.unilateralness` | 单边趋势惩罚权重 | 高=回避持续单边行情 |
| `volume_drop_pct` | 粗筛丢弃的最低成交量比例 | `0`=不筛；`0.884`=丢掉后 88.4% |
| `volume_ema_span_1m` | 成交量 EMA 跨度 | 越大越平滑 |
| `volatility_ema_span_1m` | 波动率 EMA 跨度 | 越大越平滑 |
| `unilateralness_ema_span_1m` | 单边度 EMA 跨度 | 默认 60，半衰期约 42 分钟 |

### 7.2 组合 -> 行为

| 组合 | 行为含义 |
|---|---|
| 所有 weight = 0 | 自动归一化为“只看 `ema_readiness`” |
| `volatility` 权重最高 | 选当前最活跃的币，适合短线/网格 |
| `volume` 权重最高 | 选流动性最好的币，降低滑点 |
| `ema_readiness` 权重最高 | 选最接近触发价的币，开仓最快 |
| `unilateralness` 权重高 | 回避单边趋势，适合震荡策略 |
| `volume_drop_pct=0` | 不做流动性粗筛，候选更全 |
| `volume_drop_pct` 很高 | 只留极少数高量币，集中度上升 |
| `n_positions >= 候选数` | forager 排名几乎无意义，人人有槽 |
| `n_positions < 候选数` | forager 才真正开始“选人” |

### 7.3 ETH / SOL 实例

| 参数 | ETH default | ETH/SOL recommended | 含义 |
|---|---:|---:|---|
| `score_weights.volatility` | 0.61 | 1.0 | default 偏波动；推荐版纯波动驱动 |
| `score_weights.ema_readiness` | 0.21 | 0 | default 兼顾入场时机 |
| `score_weights.volume` | 0.18 | 0 | default 兼顾流动性 |
| `volume_drop_pct` | 0.04 | 0.884 | 推荐版粗筛极狠 |
| `volatility_ema_span_1m` | 2274 | 101 | default 长窗口；推荐版对近期波动敏感 |

> 注意：推荐版 `n_positions=1` 且只批准单币，forager 实际不起作用；这套权重是“模板继承”，换到多币时会立刻生效。

---

## 8. `bot.<side>.entry_cooldown`：加仓节流

### 8.1 参数清单与公式

| 参数 | 作用 |
|---|---|
| `base_duration_minutes` | 基础冷却分钟数 |
| `min_duration_minutes` | 冷却下限 |
| `max_duration_minutes` | 冷却上限（`null`=不封顶） |
| `weights_minutes.exposure_ratio` | 按 `we_ratio` 增加的分钟数 |
| `weights_minutes.adverse_directionality` | 按逆风单边度增加的分钟数 |

```text
duration = clamp(base
               + exposure_ratio * exposure_weight
               + adverse_score * adverse_weight,
               min, max)
```

### 8.2 组合 -> 行为

| 组合 | 行为含义 |
|---|---|
| `base=0` + 无权重 | 冷却为 0，允许同时挂完整入场阶梯 |
| `base>0` | 每次加仓后强制等待，阶梯被时间切片 |
| `base=0` + `exposure` 权重 >0 | 平仓时无冷却；仓位越重，加仓越慢 |
| `base=0` + `adverse` 权重 >0 | 只在逆风单边时延迟，顺风不延迟 |
| `min=max=固定值` | 恒定冷却，便于回测复现 |
| 分数分钟（如 0.05） | 约 3 秒，用于日内高频节流 |

### 8.3 ETH 实例

- ETH default：`base=24.1`，权重全 0 → **每 24 分钟最多加一单**，配合 `retracement>0` 形成慢速 DCA。
- ETH/SOL recommended：`base=0` → **允许同时挂完整被动阶梯**。

---

## 9. `live`：执行层参数

执行层不改变策略意图，但会显著改变“意图能否落地”。

### 9.1 币种与模式

| 参数 | 组合含义 |
|---|---|
| `approved_coins.long/short` | 列表=白名单；空=关闭该方向；`"all"`=全部可用币 |
| `ignored_coins` | 黑名单，优先级高于白名单 |
| `auto_gs=true` | 被移除的币若有仓，平完后自动 graceful stop |
| `auto_gs=false` | 被移除的币转 manual，需人工处理 |
| `forced_mode_long/short` | 强制所有币进入 `m/gs/t/p` 模式 |
| `hedge_mode=true` + 两侧都批准同币 | 允许同币同时持多空（需交易所支持） |
| `hedge_mode=true` + 单向交易所 | 实际仍按单向运行 |

> ETH default 同时批准 `long:["ETH"]` 与 `short:["ETH"]`，`hedge_mode=true`，且两侧 `TWEL=1.5`。组合含义是：**ETH 可以同时开多和空，两侧各自独立占用 1.5 总暴露预算**。这在震荡市可对冲，在单边市会双向消耗亏损预算。

### 9.2 杠杆与保证金

| 参数 | 组合含义 |
|---|---|
| `leverage` | 必须 ≥ 多空 TWEL 之和，否则会因保证金不足下不了单 |
| `margin_mode_preference` | `cross` 需全仓；`isolated` 只接受逐仓；`auto*` 按交易所能力选 |
| `balance_override` | 固定余额，用于 dry-run / 调试 |
| `balance_hysteresis_snap_pct` | 余额抖动吸附；`0`=关闭；`>0.05` 边界行为不直观 |

### 9.3 下单与执行

| 参数 | 组合含义 |
|---|---|
| `market_orders_allowed=false` | 只挂限价单，成本可控但可能不成交 |
| `market_orders_allowed=true` + `market_order_near_touch_threshold=0.001` | 价格距市价 0.1% 内或已穿越时转市价 |
| `limit_order_create_max_market_dist_pct=0.8` | 买价低于 `market*0.2`、卖价高于 `market*1.8` 的单直接跳过 |
| `time_in_force` | 默认 GTC；改 IOC/FOK 会改变挂单存活语义 |
| `max_n_creations_per_batch` < `max_n_cancellations_per_batch` | 先撤后挂，保证有槽位 |
| `order_match_tolerance_pct=0.0002` | 0.02% 内视为同一单，减少撤改 |
| 订单替换 churn gate | 抑制高频撤改，接近市价的单始终豁免 |

### 9.4 账户级风控闸门

| 参数 | 组合含义 |
|---|---|
| `max_realized_loss_pct=1.0` | 默认关闭；`<=0` 禁止任何亏损平仓；`0.05` 表示最多亏到峰值余额的 95% |
| `filter_by_min_effective_cost=true` | 首仓金额低于交易所最小成本时直接剔除该币 |
| `minimum_coin_age_days=60` | 新币上市不足 60 天不交易 |
| `pnls_max_lookback_days=30` | 已实现盈亏回看窗口；HSL 启用时必须在 1~90 天 |
| `exchange_symbol_unavailable_cooldown_hours=6` | 交易所明确报该币不可交易后，冷却 6 小时 |

> `filter_by_min_effective_cost` 与 `initial_qty_pct` 是一组强耦合：ETH default 首仓仅 0.81%，小余额账户很容易被“最小成本”筛掉；推荐版 3.13% 则更容易通过。

### 9.5 数据与预热

| 参数 | 组合含义 |
|---|---|
| `max_memory_candles_per_symbol` | RAM 内 1m K 线上限 |
| `max_disk_candles_per_symbol_per_tf` | 磁盘每币每周期上限 |
| `inactive_coin_candle_ttl_minutes` | 非活跃币 K 线保鲜时长 |
| `max_active_candle_tail_gap_minutes=10` | 活跃币尾部缺口容忍度，超出则暂停该币交易 |
| `max_ohlcv_fetches_per_minute=30` | 公共行情请求预算；`0`=不拉新数据 |
| `defer_broad_candle_warmup=true` | 先热交易关键币，后台补全其余币 |
| `warmup_ratio=0.3` | 预热取最长 EMA 跨度的 30% |
| `max_warmup_minutes=0` | 不限制预热窗口 |
| `warmup_concurrency=0` | 自动决定并发预热数 |

### 9.6 成交与对账

| 参数 | 组合含义 |
|---|---|
| `fills_recent_overlap_minutes=10` | 常规增量成交查询回看 10 分钟 |
| `fills_confirmation_overlap_minutes=60` | 关键状态确认时回看 60 分钟 |
| `fee_pct_fallback` / `fee_pct_sanity_abs_max` | 手续费缺失或异常时的兜底与合理性上限 |
| `fee_conversion_max_age_ms` | 非计价币手续费转换行情最大时效 |

---

## 10. `backtest`：回测层参数

| 参数 | 组合含义 |
|---|---|
| `start_date` / `end_date="now"` | 回测窗口；`now`=今天 |
| `starting_balance` | 初始余额，决定最小成本与仓位规模 |
| `exchanges` | 数据源顺序；第一个是成交量归一化基准 |
| `dynamic_wel_by_tradability=true` | 单币回测 WEL=TWEL，多币按可交易数压缩 |
| `dynamic_wel_by_tradability=false` | 与 live 一致，按 `n_positions` 固定分母 |
| `candle_interval_minutes=1` | 保留 1 分钟成交顺序；调大可加速但丢失区间内顺序 |
| `maker_fee_override` / `taker_fee_override` | 覆盖交易所费率，便于统一对比 |
| `market_order_slippage_pct=0.0005` | 市价单滑点 |
| `limit_order_fill_buffer_pct=0` | 限价单需要穿越多少才成交 |
| `liquidation_threshold=0.05` | 权益跌到初始的 5% 提前终止；**不是 5% 回撤** |
| `btc_collateral_cap` | `0`=全 USD；`1`=全 BTC；`>1`=带杠杆 BTC 抵押 |
| `filter_by_min_effective_cost` | 回测中同样剔除首仓金额过小的币 |
| `volume_normalization=true` | 跨交易所成交量归一化 |
| `gap_tolerance_ohlcvs_minutes` | 允许填补的数据空洞上限 |
| `scenarios` | 多场景（币组/日期/覆盖）套件回测 |
| `reducer` | 场景结果聚合方式：`mean`/`median`/`max`/`min`/`std` |
| `visible_metrics` | 终端展示哪些指标；`[]`=全部 |

组合要点：

- `liquidation_threshold` 与 `start_date` 要一起看：2021 年牛市起点的回测对空头极不友好，容易在早期就触发终止。
- `candle_interval_minutes>1` 会让“同一分钟内的先后顺序”消失，对 `entry_cooldown` 分数分钟、短周期 unstuck 的影响最大。

---

## 11. `optimize`：优化层参数

| 参数 | 组合含义 |
|---|---|
| `bounds` | `[low, high]` 连续；`[low, high, step]` 离散；单值=固定 |
| `scoring` | 目标列表；`max` 越大越好，`min` 越小越好；`_w` 后缀=近期加权 |
| `limits` | 硬性惩罚线，如回撤 > 0.8、完成率 < 0.99 |
| `backend` | `pymoo`（默认）/`deap`/`gpu`（实验） |
| `population_size=null` | 自动：NSGA-II 250，NSGA-III 500 |
| `iters` | 每次优化评估的回测次数 |
| `enable_overrides` | 约束/镜像，如 `lossless_close_trailing`、`mirror_short_from_long` |
| `fixed_params` | 按路径冻结参数 |
| `fixed_runtime_overrides` | 只在优化期间覆盖，不改保存配置 |
| `round_to_n_significant_digits` | 结果去重精度 |

组合要点：

- **单币优化 ≠ 多币可部署**：`dynamic_wel_by_tradability=true` 时，单币回测的 WEL 被放大到 TWEL；部署到多币后单仓预算变小，首仓、间距、unstuck 阈值都要重新标定。
- `lossless_close_trailing` 会强制 `close.threshold_base_pct > close.retracement_base_pct`，如果你本来就想要负 markup 止盈，就不要开这个 override。
- `mirror_short_from_long` 适合先优化多头再镜像空头，但空头的尾部风险不同，镜像后仍需单独回测。

---

## 12. `logging` / `monitor`

| 参数 | 组合含义 |
|---|---|
| `logging.level` | `0` 警告 / `1` 信息 / `2` 调试 / `3` 追踪 |
| `logging.persist_to_file` | 是否落盘并维护 `logs/{user}.log` |
| `logging.rotation` + `max_bytes_mb` + `backup_count` | 滚动日志策略 |
| `logging.memory_snapshot_interval_minutes` | 内存快照频率，排查泄漏 |
| `monitor.enabled` | 是否输出只读监控数据 |
| `monitor.snapshot_interval_seconds` | 状态快照频率 |
| `monitor.retain_days` / `max_total_bytes` | 保留与总量上限 |
| `monitor.retain_price_ticks/candles/fills` | 是否保留历史流 |
| `monitor.include_raw_fill_payloads` | 是否保留原始成交负载 |

---

## 13. ETH 与 SOL 两套实例对照

### 13.1 三份配置的定位

| 配置 | 定位 | 核心组合 |
|---|---|---|
| `eth_usdc_default_long.json` | 多槽 DCA 模板套在 ETH | `n=7, TWEL=1.5, excess=0.37, cooldown=24.1, dd=0.94, 追踪入场/出场, unstuck 早割` |
| `ETH_recommended.json` | 单币集中、被动阶梯 | `n=1, TWEL=1, cooldown=0, dd=0.74, retracement=0, unstuck 晚割小刀` |
| `SOL_recommended.json` | 单币集中、适配更高波动 | 与 ETH 推荐版同骨架，仅调宽间距、减小首仓、收紧首仓门槛、抬高止盈 |

### 13.2 ETH recommended vs SOL recommended：只差 4 个参数

两套推荐配置的 `risk`、`unstuck`、`forager`、`hsl`、`volatility spans` 完全一致，只有以下 4 个值不同：

| 参数 | ETH | SOL | 为什么 |
|---|---:|---:|---|
| `entry.threshold_base_pct` | 0.0256 | **0.037** | SOL 波动更大，需要更宽间距，避免过快打满 |
| `entry.initial_qty_pct` | 0.0313 | **0.0261** | SOL 单次波动更大，首仓更轻以控制回撤 |
| `entry.initial_ema_dist` | -0.015 | **-0.0105** | SOL 允许更靠近 EMA 带入场（绝对值更小），兼顾活跃度 |
| `close.threshold_base_pct` | 0.0047 | **0.0067** | SOL 需要更远止盈，覆盖更高噪音与手续费 |

同一套风险骨架下，这四个参数共同表达：**“SOL 更波动 → 入场更疏、首仓更轻、止盈更远”**。这不是四个独立决定，而是一组联动。

### 13.3 ETH default 的组合读法

`eth_usdc_default_long.json` 的关键组合：

```text
n_positions = 7, TWEL = 1.5, excess = 0.37
  -> base_wel = 0.2143, wel_allowed = 0.2936

entry: ema 790/1080, dist +0.0028, qty 0.0081, dd 0.94,
       threshold 0.019, we_weight 1.007, vol weights 4.58/17.68,
       retracement 0.0008 (>0), cooldown 24.1
  -> 慢速、追踪确认、越满越难加的多层 DCA

close: qty 0.84, base -0.0027, we -0.0001, vol 0.48/3.22,
       retracement 0.0005 (>0)
  -> 允许小亏、波动抬价、等回撤的厚切追踪止盈

unstuck: threshold 0.466, close_pct 0.041, loss 0.0052, dist -0.0269
  -> 较早、较大刀的解套
```

一句话：**这是一套“多槽 + 慢加仓 + 厚切追踪止盈 + 早解套”的组合**，适合多币分散；单独套在 ETH 上会显著浪费仓位预算。

### 13.4 同一参数、不同组合的语义对照

| 参数 | ETH default | ETH recommended | SOL recommended | 语义差异 |
|---|---|---|---|---|
| `n_positions` | 7 | 1 | 1 | 稀释 vs 集中 |
| `TWEL` | 1.5 | 1 | 1 | 150% vs 100% 总暴露 |
| `entry retracement` | >0 | 0 | 0 | 追踪入场 vs 被动限价 |
| `entry cooldown` | 24.1 | 0 | 0 | 时间切片 vs 同时挂阶梯 |
| `double_down_factor` | 0.94 | 0.74 | 0.74 | 近等量 vs 明显递减 |
| `close retracement` | >0 | 0 | 0 | 追踪止盈 vs 被动止盈 |
| `close qty_pct` | 0.84 | 0.1 | 0.1 | 厚切 vs 薄切 |
| `unstuck threshold` | 0.466 | 0.833 | 0.833 | 早割 vs 晚割 |
| `unstuck close_pct` | 0.041 | 0.00936 | 0.00936 | 大刀 vs 小刀 |
| HSL | 全关 | 空头开 | 空头开 | 无熔断 vs 单边熔断 |

---

## 14. 组合案例库：从“想做什么”到“怎么配”

### 案例 A：单币趋势跟随（SOL recommended）

目标：只做 SOL，吃趋势，控制单币集中风险。

```text
n_positions=1, TWEL=1, excess 任意(被上限归零)
entry: ema 770/210, dist -0.0105, qty 0.0261, dd 0.74
       threshold 0.037, we_weight 0.135, vol_1h 2.4
       retracement 0, cooldown 0
close: qty 0.1, base 0.0067, we -0.004, vol_1h 1.0, retracement 0
unstuck: threshold 0.833, close_pct 0.00936, loss 0.00523, dist -0.064
HSL: 空头开、多头关
```

含义：宽间距被动阶梯，薄切止盈，晚割小刀，空头有独立熔断。

### 案例 B：单币低波动震荡（ETH low_vol_osc 方向）

目标：在低波动震荡中高频吃小波段，降低解套占比。

参考 `docs/针对性配置文件调参数.md` 的建议组合：

```text
entry.initial_qty_pct: 4.5% -> 3.0%
entry.threshold_base_pct: 1.37% -> 1.7%
entry.double_down_factor: 0.78 -> 0.72
unstuck.threshold: 0.88 -> 0.75
unstuck.close_pct: 0.7% -> 1.2%
```

含义：首仓更轻、间距更宽、加仓更慢、解套更早且每刀更大，把“8 层深链”压到约 5 层。

### 案例 C：多币分散 DCA（ETH default 模板）

目标：多币、多槽、慢铺仓，用分散度换稳定性。

```text
n_positions=7, TWEL=1.5, excess=0.37
entry: 慢 EMA, dd 0.94, cooldown 24.1, retracement 0.0008
close: qty 0.84, base -0.0027, retracement 0.0005
unstuck: threshold 0.466, close_pct 0.041
```

含义：每个币慢慢加、慢慢等回撤止盈、被套较早割；7 个槽位互相补贴亏损。

### 案例 D：防御型（高波动/空头）

目标：限制尾部风险，宁可少赚。

```text
TWEL=0.5 (或更低)
position_exposure_enforcer_enabled=true, threshold=1.0
total_exposure_enforcer_enabled=true, threshold=1.0
max_realized_loss_pct=0.05
HSL enabled=true, red_threshold=0.15, cooldown=2160, restart=always
panic_close_order_type=market
```

含义：暴露减半、超限即削、亏损闸门 + 权益熔断双重保护；代价是收益与成交频率下降。

### 案例 E：震荡双向（hedge）

目标：同币多空对冲震荡。

```text
hedge_mode=true
approved_coins.long=["ETH"], short=["ETH"]
两侧各自 TWEL=1.5
HSL: 两侧独立 coin 模式
```

含义：多空可同时存在，各自独立预算与熔断。风险：单边行情中两侧同时亏损，亏损预算被双倍消耗；空头在长牛窗口可能持续失血。建议给空头单独更低的 TWEL 或更敏感的 HSL。

---

## 15. 调参顺序与检查清单

### 15.1 推荐顺序（先结构，后数值）

1. **定方向与币种**：`approved_coins`、`hedge_mode`、`ignored_coins`。
2. **定预算结构**：`n_positions`、`TWEL`、`we_excess_allowance_pct`。
3. **定入场骨架**：EMA spans、`ema_gate_mode`、`initial_ema_dist`、`initial_qty_pct`、`double_down_factor`。
4. **定加仓节奏**：`threshold_base_pct`、weight、`retracement_base_pct`、`entry_cooldown`。
5. **定出场**：`close.qty_pct`、`close.threshold_*`、`close.retracement_*`。
6. **定亏损侧**：`unstuck.threshold`、`close_pct`、`loss_allowance_pct`、`ema_dist`。
7. **定熔断**：HSL 的 `enabled`、`red_threshold`、`cooldown`、`restart`、`panic type`。
8. **定执行**：杠杆、市价开关、最小成本过滤、下单批次、churn gate。
9. **回测/优化**：先单变量，再成对，最后联合；注意 WEL 分母差异。

### 15.2 上线前检查清单

- [ ] `leverage` ≥ 多空 TWEL 之和
- [ ] `n_positions` 与实际批准币数匹配（避免预算闲置）
- [ ] `TWEL=0` 的方向是否真的想关闭
- [ ] `we_excess_allowance_pct>0` 是否因 `n_positions=1` 而无效
- [ ] `filter_by_min_effective_cost` 与 `initial_qty_pct` 是否会把小余额账户筛空
- [ ] `entry.retracement_base_pct` 是否为 0（决定“被动阶梯”还是“追踪入场”）
- [ ] `entry_cooldown=0` 是否会一次挂出过多阶梯单
- [ ] `close.retracement_base_pct=0` 且 `close.threshold_we_weight=0` 时，`qty_pct` 已失效
- [ ] `close.threshold_base_pct<=0` 是否是刻意允许负 markup
- [ ] `unstuck.loss_allowance_pct` 是否足以覆盖交易所最小下单量
- [ ] `max_realized_loss_pct<1` 是否会挡住 unstuck/执行器
- [ ] HSL 启用时 `restart_after_red_policy` 已迁移为 `always`/`never`
- [ ] HSL 启用时 `pnls_max_lookback_days` 在 1~90
- [ ] `pnls_max_lookback_days` 覆盖了 unstuck 的亏损预算窗口
- [ ] 回测 `dynamic_wel_by_tradability` 与实盘部署的币数一致

---

## 16. 常见坑（组合层面）

1. **WEL 分母不一致**：单币回测 `WEL=TWEL`，多币实盘 `WEL=TWEL/n_positions`。同一组 `initial_qty_pct` 在两边含义不同。
2. **`n_positions` 大于实际币数**：每个槽都被稀释，单币永远打不满，资本利用率低（ETH default 只批 ETH 即如此）。
3. **`we_excess_allowance_pct` 在单槽下失效**：`n_positions=1` 时上限为 0，写了也白写。
4. **`close.qty_pct` 被“退化”**：`retracement=0` 且 `threshold_we_weight=0` 时，递归阶梯坍缩为一次性全平。
5. **负的 `close.threshold_base_pct` 是特性不是错误**：配合正波动权重，可以在高波动时把 markup 推回盈利区。
6. **`entry.initial_ema_dist` 的符号**：正值=等待价格到带外（更耐心），负值=允许带内成交（更积极）。
7. **`ema_gate_mode` 不参与优化**：它是固定枚举，改它等于改策略结构，不是数值微调。
8. **`unstuck` 是主要亏损来源**：ETH 历史成交中 90%+ 的已实现亏损来自 unstuck，调亏损侧优先调它。
9. **`unstuck.threshold` 只是资格线**：不是目标剩余暴露，`close_pct` 可能让它一次跨过阈值。
10. **`loss_allowance_pct` 是预算不是硬上限**：交易所最小下单量可能让单笔超过剩余预算。
11. **`max_realized_loss_pct` 会挡住自动减仓**：设得太小，unstuck/执行器会被静默阻止。
12. **HSL 旧字段**：`restart_after_red_policy="threshold"` 是历史值，v8.6 启用前必须迁移。
13. **`entry_cooldown` 分数分钟**：回测按 1 分钟决策，正的分分钟值等价于“等到下一分钟”，实际延迟可能远大于设定值。
14. **`candle_interval_minutes>1`**：丢失区间内成交顺序，对短周期入场/解套组合影响最大。
15. **`filter_by_min_effective_cost`**：小首仓 + 小余额 = 大量币被剔除，回测与实盘可能选出完全不同的币集。
16. **forager 只在候选数 > 槽位时起作用**：单币配置里调 forager 权重没有实际效果。
17. **`mirror_short_from_long` 不是风险等价**：空头尾部风险与多头不同，镜像后必须单独回测。
18. **`lossless_close_trailing` 会禁止负 markup**：如果你依赖负 markup 快速减仓，不要开。

---

## 17. 一页速查：参数组合 -> 策略画像

| 参数组合 | 策略画像 |
|---|---|
| `n=1, TWEL=1, retracement=0, cooldown=0` | 单币、满仓、被动阶梯 |
| `n=7, TWEL=1.5, excess>0, cooldown>0` | 多币分散、慢速 DCA |
| `dd<1, threshold_we_weight>0, vol_weights>0` | 递减、越满越慢、高波动自适应 |
| `dd>1` | 马丁递增，高风险 |
| `close retracement>0` | 追踪止盈，等回撤 |
| `close retracement=0, we_weight!=0` | 递归止盈阶梯 |
| `close retracement=0, we_weight=0` | 一次性全平 |
| `unstuck threshold 低 + close_pct 大` | 早割大刀，快速腾空间 |
| `unstuck threshold 高 + close_pct 小` | 晚割小刀，尽量等反弹 |
| `HSL enabled + cooldown 长 + restart=always` | 熔断后强制休息 |
| `HSL enabled + restart=never` | 熔断后需人工重启 |
| `max_realized_loss_pct<1` | 全局亏损闸门，优先保本 |
| `market_orders_allowed=true` | 追求成交，接受滑点 |
| `market_orders_allowed=false` | 追求成本，接受不成交 |

---

## 18. 参考

- [configuration.md](configuration.md)：参数清单与默认值
- [config.bot.md](config.bot.md)：Rust 侧公式与执行顺序
- [risk_management.md](risk_management.md)：WEL/TWEL、excess、执行器、亏损闸门
- [equity_hard_stop_loss.md](equity_hard_stop_loss.md)：HSL 公式与生命周期
- [forager.md](forager.md)：选币排名规则
- [adaptive_entry_cooldown.md](adaptive_entry_cooldown.md)：自适应冷却公式
- [针对性配置文件调参数.md](针对性配置文件调参数.md)：ETH 成交过程与调参建议
- [metrics.md](metrics.md)：指标口径

> 本文中的 ETH/SOL 数值来自本地配置样本，属于工作区私有材料；对外发布前请只保留 `configs/examples/` 中的模板数值。
