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
    "secret": "刚才生成的 Secret 密钥"
  }
}
```

`chmod 600` 保护密钥文件。

### 2. 把接口指向模拟盘（测试网）

Passivbot 默认连币安主网。创建 `/opt/passivbot/custom_endpoints.json`，把合约 REST 域名重写到模拟盘测试网：

```json
{
  "defaults": {
    "disable_ws": true,
    "rest": {
      "rewrite_domains": {
        "https://fapi.binance.com": "https://testnet.binancefuture.com"
      }
    }
  }
}
```

要点：

- 模拟盘 API Key 对应的合约测试网域名为 `testnet.binancefuture.com`
- 测试阶段建议 `disable_ws: true`（走 REST 轮询，行为最稳）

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

## 六、常见问题

| 问题 | 说明 |
|---|---|
| 一直报签名/权限错误 | 确认 Key/Secret 复制完整无空格；Secret 只显示一次，拿不准就删掉重建 |
| 报 IP 限制错误 | 创建 API 时若设了 IP 白名单，把部署机公网 IP 加进去 |
| 行情有但下单失败 | 确认权限里有「允许合约」；模拟盘需要先在网页端开通模拟合约账户 |
| 想再开一个测试 bot | 复制一份密钥段（换个名字如 `binance_demo_02`）或用同一 Key 配不同的 `PB_USER` 均可 |
| 转正式 | 删除 `custom_endpoints.json` 的重写（或整个文件），换主网 API Key，其余不变 |
