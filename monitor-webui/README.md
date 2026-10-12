# Passivbot Monitor Web UI

基于 Vite + React + Tailwind CSS 构建的 Passivbot v8 监控系统现代化 Web 界面。

## 特性

- **响应式设计**：完美适配桌面端和移动端（手机/平板）
- **国际化支持**：简体中文和英文双语界面
- **实时监控**：通过 WebSocket 连接 Passivbot Monitor Relay，实时展示机器人状态
- **多机器人管理**：支持同时监控多个 Passivbot 实例
- **现代化 UI**：使用 Tailwind CSS 构建的现代化界面

## 技术栈

- **前端框架**：React 19
- **构建工具**：Vite 8
- **样式方案**：Tailwind CSS 3
- **路由管理**：React Router DOM 7
- **国际化**：i18next + react-i18next
- **数据通信**：WebSocket + HTTP API

## 快速开始

### 安装依赖

```bash
cd monitor-webui
npm install
```

### 开发模式

```bash
npm run dev
```

访问 http://localhost:5173

### 构建生产版本

```bash
npm run build
```

构建产物位于 `dist/` 目录。

### 预览生产版本

```bash
npm run preview
```

### 测试与检查

```bash
npm test          # vitest 单测：状态判定、快照合并、WS 重连、i18n 回退、格式化
npm run lint      # oxlint
```

## 配置

### 开发环境代理

在 `vite.config.js` 中配置了 API 和 WebSocket 代理，默认指向 `http://127.0.0.1:8765`（Passivbot Monitor Relay 默认端口）。

如果你的 Relay 服务运行在不同地址，请修改 `vite.config.js` 中的代理配置。

> **必须为 relay 放行开发服务器来源**：浏览器通过 `http://127.0.0.1:5173` 连接 WebSocket 时会带上
> `Origin: http://127.0.0.1:5173`，而 relay 默认只接受自身端口推导出的来源，握手会被拒绝
> （控制台报 403，页面停留在"重新连接中"）。开发时需追加该来源：
>
> ```bash
> passivbot tool monitor-relay --monitor-root monitor --allowed-origin http://127.0.0.1:5173
> ```
>
> 换成局域网/手机调试时同理，把实际访问地址（如 `http://192.168.1.10:5173`）加入 `--allowed-origin`
> 才能在手机上看到实时数据；HTTP 快照接口不受影响，只有 WebSocket 会校验 `Origin`。

### 生产环境部署

构建后的静态文件位于 `dist/` 目录，可以部署到任何静态文件服务器。需要配置反向代理以支持：

1. WebSocket 连接（`/ws`）
2. HTTP API 端点（`/snapshot`, `/health`, `/pnl_stats`）

> 经反向代理访问时，relay 必须追加 `--allowed-origin https://<对外域名>`，否则请求会被
> Host 白名单校验拒绝（403）。完整的访问控制、发布与回滚、排障步骤见
> [Monitor 部署与安全说明](../docs/monitor-deployment-security.md)。

示例 Nginx 配置：

```nginx
server {
    listen 80;
    server_name monitor.example.com;

    root /path/to/monitor-webui/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /ws {
        proxy_pass http://127.0.0.1:8765;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }

    location ~ ^/(snapshot|health|pnl_stats) {
        proxy_pass http://127.0.0.1:8765;
        proxy_set_header Host $host;
    }
}
```

## 项目结构

```
monitor-webui/
├── src/
│   ├── components/          # 可复用组件
│   │   ├── Navbar.jsx       # 导航栏
│   │   ├── ConnectionStatus.jsx  # 连接状态指示器
│   │   └── BotCard.jsx      # 机器人卡片
│   ├── pages/               # 页面组件
│   │   ├── Dashboard.jsx    # 机器人总览页
│   │   ├── BotDetail.jsx    # 机器人详情页
│   │   └── Settings.jsx     # 设置页
│   ├── context/             # React Context
│   │   └── MonitorContext.jsx  # 监控数据状态管理
│   ├── services/            # 服务层
│   │   ├── monitorHttpClient.js      # HTTP API 客户端
│   │   └── monitorWebSocketClient.js # WebSocket 客户端
│   ├── i18n/                # 国际化
│   │   ├── config.js        # i18n 配置
│   │   └── locales/         # 翻译资源
│   │       ├── en.json      # 英文
│   │       └── zh-CN.json   # 简体中文
│   ├── utils/               # 格式化与状态判定纯函数
│   ├── App.jsx              # 主应用组件
│   ├── main.jsx             # 应用入口
│   └── index.css            # 全局样式
├── index.html               # HTML 模板
├── vite.config.js           # Vite 配置
├── tailwind.config.js       # Tailwind 配置
├── postcss.config.js        # PostCSS 配置
└── package.json             # 项目依赖
```

## 功能说明

### 机器人总览页

- 显示所有可见的 Passivbot 实例
- 每个机器人卡片展示：交易所、用户、权益、持仓数、运行时间、状态
- 支持搜索和按状态筛选
- 点击卡片进入机器人详情页

### 机器人详情页

- 展示单个机器人的详细信息
- 账户摘要：权益、余额、运行时间、循环耗时
- 持仓列表：币种、方向、数量、价格、未实现盈亏、仓位占比
- 订单列表：当前挂单信息

### 连接状态

- 实时显示 WebSocket 连接状态
- 显示最后更新时间
- 自动重连机制（指数退避 + 随机抖动）

### 国际化

- 支持简体中文和英文
- 语言偏好保存在 localStorage
- 默认使用浏览器语言，回退到英文

## 开发指南

### 添加新的翻译

在 `src/i18n/locales/en.json` 和 `src/i18n/locales/zh-CN.json` 中添加对应的 key-value 对。

### 添加新的页面

1. 在 `src/pages/` 创建页面组件
2. 在 `src/App.jsx` 的 `<Routes>` 中添加路由

### 添加新的组件

在 `src/components/` 创建组件，使用 Tailwind CSS 编写样式。

## 兼容性

- 现代浏览器（Chrome、Firefox、Safari、Edge）
- 移动端浏览器（iOS Safari、Android Chrome）
- 需要支持 WebSocket 和 ES6+

## 许可证

与 Passivbot 项目保持一致。

## 相关链接

- [Passivbot 官方仓库](https://github.com/enarjord/passivbot)
- [Passivbot 监控文档](https://github.com/enarjord/passivbot/blob/master/docs/monitor.md)
- [监控接口契约](../docs/monitor-api-contract.md)
- [部署与安全说明](../docs/monitor-deployment-security.md)
- [PRD 需求文档](../docs/passivbot_v8_monitor_upgrade_prd.md)
