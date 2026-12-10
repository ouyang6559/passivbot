/*
 * Passivbot Monitor —— 原生前端逻辑（无构建步骤、无第三方依赖）。
 *
 * 由 monitor_relay 直接托管：/dashboard + /dashboard/assets/dashboard.js。
 * 纯逻辑（格式化、状态映射、过滤、消息合并）挂在 globalThis.PassivbotMonitor 上，
 * 便于用 `node --test` 直接加载断言，不需要任何打包工具。
 */
(function (global) {
  "use strict";

  var PLACEHOLDER = "--";
  var MAX_RECENT_EVENTS = 60;
  // 已连接但超过该时长没有收到任何更新时，视为数据可能已过期
  var STALE_HINT_MS = 120000;
  var LANGUAGE_STORAGE_KEY = "passivbot-monitor-language";
  var COIN_SELECTION_STORAGE_KEY = "passivbot-monitor-cmc-selection";
  var FALLBACK_LANGUAGE = "en";
  var VALID_STATUSES = ["all", "active", "stale", "offline"];
  var RECONNECT_BASE_DELAY_MS = 1000;
  var RECONNECT_MAX_DELAY_MS = 30000;
  var RECONNECT_JITTER_MS = 500;
  var SNAPSHOT_POLL_MS = 3000;
  var HEALTH_POLL_MS = 15000;
  var MS_PER_DAY = 86400000;
  var MAX_MARKET_ROWS = 60;
  var MAX_EVENT_ROWS = 10;
  var MAX_TRAILING_ROWS = 12;

  /* ================================ i18n ================================ */

  var TRANSLATIONS = {
    en: {
      common: {
        loading: "Loading...",
        retry: "Retry",
        search: "Search",
        noData: "No data available",
        unknown: "Unknown",
        yes: "Yes",
        no: "No"
      },
      nav: {
        dashboard: "Dashboard",
        settings: "Settings",
        toggleLanguage: "Toggle language",
        primary: "Primary navigation"
      },
      status: {
        all: "All",
        active: "Active",
        stale: "Stale",
        offline: "Offline",
        connecting: "Connecting",
        disconnected: "Disconnected",
        waiting: "Waiting",
        met: "Met",
        ok: "OK",
        disabled: "Disabled",
        none: "None"
      },
      bot: {
        overview: "Bot Overview",
        exchange: "Exchange",
        user: "User",
        equity: "Equity",
        balance: "Balance",
        positions: "Positions",
        orders: "Orders",
        uptime: "Uptime",
        lastUpdate: "Last Update",
        noBots: "No bots found",
        searchPlaceholder: "Search bots...",
        market: "Market Overview",
        symbolCount_one: "{{count}} symbol",
        symbolCount_other: "{{count}} symbols",
        botCount_one: "{{count}} bot",
        botCount_other: "{{count}} bots",
        loopTime: "Loop Time",
        hsl: "HSL",
        detailUnavailable: "This bot is not currently available or its monitor data has not been loaded yet.",
        noOpenPositions: "No open positions",
        noActiveOrders: "No active orders",
        noRecentEvents: "No recent events",
        recentEvents: "Recent Events",
        trailing: "Trailing",
        forager: "Forager",
        unstuck: "Unstuck",
        noTrailingOrders: "No trailing orders",
        slots: "Slots",
        open: "Open",
        next: "Next",
        topRankings: "Top Rankings",
        enabled: "Enabled",
        disabled: "Disabled",
        orderOpen: "Order Open",
        allowance: "Allowance",
        nextSymbol: "Next Symbol",
        targetPrice: "Target Price",
        distance: "Distance",
        switchInstance: "Switch bot"
      },
      dashboard: {
        adjustFilters: "Try adjusting your search or filters.",
        noBotsHint: "No bots are currently connected. Check that your Passivbot instances are running and publishing monitor data."
      },
      position: {
        symbol: "Symbol",
        side: "Side",
        size: "Size",
        price: "Price",
        unrealizedPnl: "Unrealized PnL",
        walletExposure: "Wallet Exposure",
        notional: "Notional",
        long: "Long",
        short: "Short"
      },
      order: {
        buy: "Buy",
        sell: "Sell"
      },
      connection: {
        snapshotFailed: "Monitor data could not be loaded",
        snapshotFailedHint: "The relay may be unavailable, or the request may be blocked. Check the connection and try again.",
        wsConnected: "Connected",
        wsDisconnected: "Disconnected",
        reconnecting: "Reconnecting...",
        staleHint: "No updates for a while",
        lastUpdate: "Last update",
        relayChecking: "Relay: checking",
        relayHealthy: "Relay: available",
        relayUnavailable: "Relay: unavailable"
      },
      settings: {
        language: "Language",
        preferences: "Preferences"
      },
      auth: { title: "Sign in to {{name}}", username: "Username", password: "Password", remember: "Remember me (30 days)", login: "Log in", logout: "Log out", invalid: "Invalid username or password.", throttled: "Too many login attempts. Try again shortly.", unconfigured: "Login is not configured on this server.", unavailable: "Authentication service is unavailable." },
      coins: { title: "CoinMarketCap coin picker", search: "Search by name or symbol", load: "Load listings", copy: "Copy selected", selected: "Selected coins", loading: "Loading CoinMarketCap listings...", loaded: "{{count}} coins loaded from CoinMarketCap.", unavailable: "CoinMarketCap is unavailable or its API key is not configured.", copied: "Selected symbols copied.", copyUnavailable: "Clipboard access is unavailable in this browser." },
      containers: { title: "Local Passivbot containers", disabled: "Container control is disabled.", loading: "Loading container status...", unavailable: "Docker status is unavailable.", notCreated: "Not created", start: "Start", stop: "Stop", working: "Sending container action...", started: "Container started.", stopped: "Container stopped.", failed: "Container action failed." },
      notify: { title: "Email alerts", disabled: "Email notifications are disabled on this server.", loading: "Loading notification settings...", unavailable: "Notification settings are unavailable.", unconfigured: "Not configured yet. Fill in the form and save.", fileMode: "Managed by the server's notify config file; web editing is disabled.", saved: "Notification settings saved and active.", saveFailed: "Saving failed: {{error}}", saving: "Saving...", sendTest: "Send test email", testing: "Sending test email...", testOk: "Test email delivered.", testFail: "Test email failed: {{error}}", save: "Save", stats: "Sent {{sent}} · failed {{failed}} · throttled {{throttled}}", smtpHost: "SMTP host", smtpPort: "SMTP port", smtpUser: "SMTP username", smtpPassword: "SMTP password", passwordKeep: "leave blank to keep current", sender: "Sender (optional)", security: "Security", securitySsl: "SSL (465)", securityStarttls: "STARTTLS (587)", securityNone: "None", recipients: "Recipients", recipientsHint: "a@example.com, b@example.com", maxHour: "Max emails / hour", priceRule: "Price move alerts", upnlRule: "Unrealized PnL alerts", stopRule: "Stop-loss (HSL) alerts", pct: "Move ≥ %", window: "Window (min)", cooldown: "Cooldown (min)", direction: "Direction", dirBoth: "Rise & fall", dirUp: "Rise only", dirDown: "Fall only", dirGain: "Gains only", dirDrop: "Drops only", quote: "Change ≥ (quote)" },
      fills: { title: "Recent Fills", highlightHint: "|net| > 2 tinted", time: "Time", side: "Side", type: "Type", buy: "buy", sell: "sell", long: "long", short: "short", empty: "No fills in the local cache yet", unavailable: "Fill history is unavailable.", noCache: "No fill cache for this account." },
      time: {
        justNow: "Just now",
        minutesAgo_one: "{{count}} min ago",
        minutesAgo_other: "{{count}} min ago",
        hoursAgo_one: "{{count}} hr ago",
        hoursAgo_other: "{{count}} hr ago",
        daysHours: "{{days}}d {{hours}}h",
        hoursMinutes: "{{hours}}h {{minutes}}m"
      },
      pnl: {
        title: "PnL Statistics",
        daily: "Daily",
        weekly: "Weekly",
        monthly: "Monthly",
        d60: "60D",
        d90: "90D",
        d180: "180D",
        year: "Year",
        netPnl: "Net PnL",
        grossPnl: "Gross PnL",
        fees: "Fees",
        trades: "Fills",
        volume: "Volume (quote)",
        winRate: "Profitable fills",
        period: "Period",
        netShare: "Net %",
        longContribution: "Long PnL",
        longShare: "Long %",
        longProfit: "Long profit",
        longLoss: "Long loss",
        longFees: "Long fees",
        longFeeShare: "Long fee %",
        shortContribution: "Short PnL",
        shortShare: "Short %",
        shortProfit: "Short profit",
        shortLoss: "Short loss",
        shortFees: "Short fees",
        shortFeeShare: "Short fee %",
        cumulative: "Cumulative",
        returnRate: "Return",
        feeShare: "Fee %",
        winLoss: "Profit / loss fills",
        baseline: "baseline (current equity)",
        fills_one: "{{count}} fill",
        fills_other: "{{count}} fills",
        since: "since {{date}}",
        knownGaps_one: "{{count}} known gap",
        knownGaps_other: "{{count}} known gaps",
        scope: "scope {{scope}}",
        nonAuthoritative: "Non-authoritative",
        nonAuthoritative_one: "{{count}} row excluded",
        nonAuthoritative_other: "{{count}} rows excluded",
        loading: "Loading PnL statistics...",
        noFocusedBot: "No focused bot.",
        noStats: "No PnL statistics for this bot.",
        unavailable: "Unavailable: {{reason}}",
        unknownReason: "unknown",
        emptyPeriods: "No realized PnL periods.",
        emptySymbols: "No symbol PnL for the selected period."
      },
      market: {
        price: "Price",
        age: "Age",
        tradable: "Tradable",
        emaBands: "EMA Bands"
      },
      focus: {
        title: "Focus Symbol",
        auto: "Auto",
        clear: "Clear Focus",
        panel: "Focus",
        approvals: "Approvals",
        lastPrice: "Last Price"
      },
      ticks: {
        title: "Price Ticks",
        price: "Price",
        age: "Age",
        noTicks: "No price ticks yet"
      }
    },
    "zh-CN": {
      common: {
        loading: "加载中...",
        retry: "重试",
        search: "搜索",
        noData: "暂无数据",
        unknown: "未知",
        yes: "是",
        no: "否"
      },
      nav: {
        dashboard: "仪表盘",
        settings: "设置",
        toggleLanguage: "切换语言",
        primary: "主导航"
      },
      status: {
        all: "全部",
        active: "活跃",
        stale: "数据陈旧",
        offline: "离线",
        connecting: "连接中",
        disconnected: "已断开",
        waiting: "等待中",
        met: "已满足",
        ok: "正常",
        disabled: "已禁用",
        none: "无"
      },
      bot: {
        overview: "机器人总览",
        exchange: "交易所",
        user: "账户",
        equity: "权益",
        balance: "余额",
        positions: "持仓",
        orders: "挂单",
        uptime: "运行时间",
        lastUpdate: "最后更新",
        noBots: "未找到机器人",
        searchPlaceholder: "搜索机器人...",
        market: "市场概览",
        symbolCount_other: "{{count}} 个币种",
        botCount_other: "{{count}} 个机器人",
        loopTime: "循环耗时",
        hsl: "HSL",
        detailUnavailable: "该机器人当前不可用，或其监控数据尚未加载。",
        noOpenPositions: "暂无持仓",
        noActiveOrders: "暂无挂单",
        noRecentEvents: "暂无近期事件",
        recentEvents: "近期事件",
        trailing: "追踪挂单",
        forager: "选币",
        unstuck: "解困",
        noTrailingOrders: "暂无追踪挂单",
        slots: "槽位",
        open: "已开启",
        next: "下一个",
        topRankings: "排名靠前",
        enabled: "已启用",
        disabled: "已禁用",
        orderOpen: "挂单进行中",
        allowance: "允许量",
        nextSymbol: "下一个币种",
        targetPrice: "目标价格",
        distance: "距离",
        switchInstance: "切换机器人"
      },
      dashboard: {
        adjustFilters: "请调整搜索或筛选条件后重试。",
        noBotsHint: "当前没有已连接的机器人。请确认 Passivbot 实例正在运行并已上报监控数据。"
      },
      position: {
        symbol: "币种",
        side: "方向",
        size: "数量",
        price: "价格",
        unrealizedPnl: "未实现盈亏",
        walletExposure: "仓位占比",
        notional: "名义价值",
        long: "多头",
        short: "空头"
      },
      order: {
        buy: "买入",
        sell: "卖出"
      },
      connection: {
        snapshotFailed: "无法加载监控数据",
        snapshotFailedHint: "Relay 可能不可用，或请求被拦截。请检查连接后重试。",
        wsConnected: "已连接",
        wsDisconnected: "已断开",
        reconnecting: "重新连接中...",
        staleHint: "较长时间未收到更新",
        lastUpdate: "最后更新",
        relayChecking: "Relay：检查中",
        relayHealthy: "Relay：可用",
        relayUnavailable: "Relay：不可用"
      },
      settings: {
        language: "语言",
        preferences: "偏好设置"
      },
      auth: { title: "登录 {{name}}", username: "用户名", password: "密码", remember: "记住我（30 天）", login: "登录", logout: "退出登录", invalid: "用户名或密码错误。", throttled: "登录尝试过多，请稍后再试。", unconfigured: "服务器尚未配置登录账户。", unavailable: "认证服务不可用。" },
      coins: { title: "CoinMarketCap 选币", search: "按名称或代码搜索", load: "加载币种", copy: "复制所选", selected: "已选币种", loading: "正在加载 CoinMarketCap 币种...", loaded: "已加载 {{count}} 个 CoinMarketCap 币种。", unavailable: "CoinMarketCap 不可用或尚未配置 API 密钥。", copied: "所选代码已复制。", copyUnavailable: "此浏览器无法访问剪贴板。" },
      containers: { title: "本机 Passivbot 容器", disabled: "容器控制已关闭。", loading: "正在读取容器状态...", unavailable: "无法读取 Docker 状态。", notCreated: "尚未创建", start: "启动", stop: "停止", working: "正在执行容器操作...", started: "容器已启动。", stopped: "容器已停止。", failed: "容器操作失败。" },
      notify: { title: "邮件通知", disabled: "此服务器已禁用邮件通知。", loading: "正在加载通知设置...", unavailable: "无法读取通知设置。", unconfigured: "尚未配置。填写表单并保存即可启用。", fileMode: "由服务器端通知配置文件管理，网页编辑已关闭。", saved: "通知设置已保存并生效。", saveFailed: "保存失败：{{error}}", saving: "正在保存...", sendTest: "发送测试邮件", testing: "正在发送测试邮件...", testOk: "测试邮件已发出。", testFail: "测试邮件发送失败：{{error}}", save: "保存", stats: "已发 {{sent}} · 失败 {{failed}} · 限流 {{throttled}}", smtpHost: "SMTP 服务器", smtpPort: "SMTP 端口", smtpUser: "SMTP 用户名", smtpPassword: "SMTP 密码", passwordKeep: "留空表示保持现有密码", sender: "发件人（可选）", security: "加密方式", securitySsl: "SSL (465)", securityStarttls: "STARTTLS (587)", securityNone: "不加密", recipients: "收件人", recipientsHint: "a@example.com, b@example.com", maxHour: "每小时最多邮件数", priceRule: "价格波动提醒", upnlRule: "未实现盈亏提醒", stopRule: "止损（HSL）提醒", pct: "波动 ≥ %", window: "时间窗口（分钟）", cooldown: "冷却（分钟）", direction: "方向", dirBoth: "涨和跌", dirUp: "仅上涨", dirDown: "仅下跌", dirGain: "仅盈利增加", dirDrop: "仅盈利回落", quote: "变动 ≥（计价币）" },
      fills: { title: "历史成交", highlightHint: "|净盈亏| > 2 高亮", time: "时间", side: "方向", type: "类型", buy: "买入", sell: "卖出", long: "多", short: "空", empty: "本地成交缓存暂无数据", unavailable: "成交历史不可用。", noCache: "此账户暂无成交缓存。" },
      time: {
        justNow: "刚刚",
        minutesAgo_other: "{{count}} 分钟前",
        hoursAgo_other: "{{count}} 小时前",
        daysHours: "{{days}} 天 {{hours}} 小时",
        hoursMinutes: "{{hours}} 小时 {{minutes}} 分钟"
      },
      pnl: {
        title: "盈亏统计",
        daily: "每日",
        weekly: "每周",
        monthly: "每月",
        d60: "60 天",
        d90: "90 天",
        d180: "180 天",
        year: "年度",
        netPnl: "净盈亏",
        grossPnl: "毛盈亏",
        fees: "手续费",
        trades: "成交笔数",
        volume: "交易量（计价币）",
        winRate: "盈利成交占比",
        period: "周期",
        netShare: "净占比",
        longContribution: "多头净盈亏",
        longShare: "多头占比",
        longProfit: "多头盈利成交",
        longLoss: "多头亏损成交",
        longFees: "多头手续费",
        longFeeShare: "多头手续费占比",
        shortContribution: "空头净盈亏",
        shortShare: "空头占比",
        shortProfit: "空头盈利成交",
        shortLoss: "空头亏损成交",
        shortFees: "空头手续费",
        shortFeeShare: "空头手续费占比",
        cumulative: "累计",
        returnRate: "收益率",
        feeShare: "手续费占比",
        winLoss: "盈利 / 亏损成交",
        baseline: "基准（当前权益）",
        fills_other: "{{count}} 笔成交",
        since: "起始 {{date}}",
        knownGaps_other: "{{count}} 处已知缺口",
        scope: "范围 {{scope}}",
        nonAuthoritative: "非权威计费",
        nonAuthoritative_other: "已排除 {{count}} 行",
        loading: "正在加载盈亏统计...",
        noFocusedBot: "当前没有聚焦的机器人。",
        noStats: "该机器人暂无盈亏统计。",
        unavailable: "不可用：{{reason}}",
        unknownReason: "未知原因",
        emptyPeriods: "暂无已实现盈亏周期。",
        emptySymbols: "所选周期暂无币种盈亏。"
      },
      market: {
        price: "价格",
        age: "更新",
        tradable: "可交易",
        emaBands: "EMA 区间"
      },
      focus: {
        title: "关注币种",
        auto: "自动",
        clear: "清除关注",
        panel: "关注",
        approvals: "审批状态",
        lastPrice: "最新价格"
      },
      ticks: {
        title: "价格变动",
        price: "价格",
        age: "时间",
        noTicks: "暂无价格数据"
      }
    }
  };

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function lookupKey(language, key) {
    var dictionary = hasOwn(TRANSLATIONS, language) ? TRANSLATIONS[language] : TRANSLATIONS[FALLBACK_LANGUAGE];
    var parts = String(key).split(".");
    var node = dictionary;
    for (var index = 0; index < parts.length; index += 1) {
      if (!node || typeof node !== "object" || !hasOwn(node, parts[index])) return undefined;
      node = node[parts[index]];
    }
    return typeof node === "string" ? node : undefined;
  }

  function interpolate(template, vars) {
    return template.replace(/\{\{(\w+)\}\}/g, function (match, name) {
      if (!vars || !hasOwn(vars, name) || vars[name] === null || vars[name] === undefined) return match;
      return String(vars[name]);
    });
  }

  // 复数规则：count 存在时优先取 key_one/key_other，取不到就回退到 key。
  function translate(language, key, vars) {
    var resolved = key;
    if (vars && hasOwn(vars, "count")) {
      var plural = Number(vars.count) === 1 ? key + "_one" : key + "_other";
      if (lookupKey(language, plural) !== undefined) resolved = plural;
      else if (lookupKey(language, key + "_other") !== undefined) resolved = key + "_other";
    }
    var template = lookupKey(language, resolved);
    if (template === undefined) template = lookupKey(FALLBACK_LANGUAGE, resolved);
    if (template === undefined) return String(key);
    return vars ? interpolate(template, vars) : template;
  }

  function isSupportedLanguage(language) {
    return hasOwn(TRANSLATIONS, language);
  }

  function resolveLanguage(stored, navigatorLanguage) {
    if (isSupportedLanguage(stored)) return stored;
    if (typeof navigatorLanguage === "string" && navigatorLanguage.toLowerCase().indexOf("zh") === 0) return "zh-CN";
    return FALLBACK_LANGUAGE;
  }

  /* ============================== 格式化 ============================== */

  function isMissing(value) {
    return value === null || value === undefined || (typeof value === "number" && !isFinite(value));
  }

  function formatPrice(value) {
    if (isMissing(value)) return PLACEHOLDER;
    return Number(value) < 1 ? Number(value).toFixed(6) : Number(value).toFixed(2);
  }

  function formatNumber(value, digits) {
    if (isMissing(value)) return PLACEHOLDER;
    return Number(value).toFixed(digits === undefined ? 2 : digits);
  }

  function formatVolumeBreakdown(total, byQuote) {
    var parts = [];
    Object.keys(byQuote || {}).sort().forEach(function (quote) {
      var value = Number(byQuote[quote]);
      if (!isFinite(value) || value === 0) return;
      parts.push(quote + " " + formatNumber(value, 2));
    });
    var totalText = formatNumber(total, 2);
    return parts.length ? totalText + " (" + parts.join(" · ") + ")" : totalText;
  }

  function formatRatioPercent(value, digits) {
    if (isMissing(value)) return PLACEHOLDER;
    return (Number(value) * 100).toFixed(digits === undefined ? 2 : digits) + "%";
  }

  function formatMoney(value, locale) {
    if (isMissing(value)) return PLACEHOLDER;
    return "$" + Number(value).toLocaleString(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function formatAgeMs(ageMs) {
    if (isMissing(ageMs) || Number(ageMs) < 0) return PLACEHOLDER;
    var value = Number(ageMs);
    if (value < 1000) return Math.round(value) + "ms";
    if (value < 60000) return (value / 1000).toFixed(1) + "s";
    if (value < 3600000) return (value / 60000).toFixed(1) + "m";
    return (value / 3600000).toFixed(1) + "h";
  }

  function formatAgeFromTs(tsMs, nowMs) {
    if (isMissing(tsMs)) return PLACEHOLDER;
    return formatAgeMs(Math.max(0, Number(nowMs) - Number(tsMs)));
  }

  function formatClockTime(ts, locale) {
    if (isMissing(ts)) return PLACEHOLDER;
    try {
      return new Date(Number(ts)).toLocaleTimeString(locale);
    } catch (error) {
      return String(ts);
    }
  }

  function formatDateOnly(ts, locale) {
    if (isMissing(ts)) return PLACEHOLDER;
    try {
      return new Date(Number(ts)).toLocaleDateString(locale);
    } catch (error) {
      return String(ts);
    }
  }

  function formatUptime(uptimeMs, t) {
    if (isMissing(uptimeMs) || Number(uptimeMs) <= 0) return PLACEHOLDER;
    var seconds = Math.floor(Number(uptimeMs) / 1000);
    var days = Math.floor(seconds / 86400);
    var hours = Math.floor((seconds % 86400) / 3600);
    var minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return t("time.daysHours", { days: days, hours: hours });
    return t("time.hoursMinutes", { hours: hours, minutes: minutes });
  }

  function formatRelativeTime(nowMs, tsMs, t) {
    if (isMissing(nowMs) || isMissing(tsMs)) return t("time.justNow");
    var seconds = Math.floor((Number(nowMs) - Number(tsMs)) / 1000);
    if (seconds < 60) return t("time.justNow");
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return t("time.minutesAgo", { count: minutes });
    return t("time.hoursAgo", { count: Math.floor(minutes / 60) });
  }

  function signedToneClass(value) {
    if (isMissing(value)) return "";
    var number = Number(value);
    if (!isFinite(number) || number === 0) return "";
    return number > 0 ? "val-pos" : "val-neg";
  }

  function formatSigned(value, digits) {
    if (isMissing(value)) return PLACEHOLDER;
    var number = Number(value);
    return (number > 0 ? "+" : "") + formatNumber(number, digits);
  }

  function shortSymbol(symbol) {
    if (!symbol) return PLACEHOLDER;
    return String(symbol).replace(":USDT", "").replace(":USDC", "");
  }

  // 从交易对解析报价稳定币（如 ETH/USDC:USDC -> USDC）。
  function quoteCurrency(symbol) {
    var s = String(symbol || "");
    var parts = s.split("/");
    var tail = parts.length > 1 ? parts[1] : s;
    return tail.split(":")[0] || "";
  }

  // 计算名义价值（数量 × 价格，以报价稳定币计价）。
  function notionalText(qty, price, symbol) {
    var q = Math.abs(Number(qty) || 0);
    var p = Number(price);
    if (!isFinite(p) || p <= 0) return PLACEHOLDER;
    var quote = quoteCurrency(symbol);
    return formatNumber(q * p, 2) + (quote ? " " + quote : "");
  }

  /* ========================= 状态与列表派生逻辑 ========================= */

  // relay 上报的 bot 状态映射：未知状态按 offline 处理，避免误报为活跃。
  function relayStatusOf(relayStatus) {
    return relayStatus === "active" || relayStatus === "stale" ? relayStatus : "offline";
  }

  function relayHealthAvailable(payload) {
    return !!payload && payload.status === "ok";
  }

  function statusToneClass(status) {
    if (status === "active") return "is-ok";
    if (status === "stale") return "is-warn";
    return "is-bad";
  }

  function isConnectionStale(connectionState, lastUpdateTs, nowMs, thresholdMs) {
    var threshold = thresholdMs === undefined ? STALE_HINT_MS : thresholdMs;
    return connectionState === "connected" && !isMissing(lastUpdateTs) && Number(nowMs) - Number(lastUpdateTs) > threshold;
  }

  var TRAILING_PNL_DAYS = {
    trailing_60d: 60,
    trailing_90d: 90,
    trailing_180d: 180,
    trailing_365d: 365
  };

  function pnlSummaryForPeriod(account, period) {
    var summary = (account && account.summary) || {};
    var days = TRAILING_PNL_DAYS[period];
    var bucket;
    if (days) {
      bucket = (account && account[period]) || {};
    } else {
      var rows = account && Array.isArray(account[period]) ? account[period] : [];
      bucket = rows.length ? rows[rows.length - 1] : {};
    }
    var wins = Number(bucket.wins || 0);
    var losses = Number(bucket.losses || 0);
    var decided = wins + losses;
    return Object.assign({}, summary, {
      gross_pnl: bucket.gross,
      fee_paid: bucket.fee,
      net_pnl: bucket.net,
      volume: bucket.volume,
      volume_by_quote: bucket.volume_by_quote || {},
      trades: bucket.trades,
      wins: wins,
      losses: losses,
      win_rate: decided ? wins / decided : null,
      pending_pnl_count: bucket.pending_pnl_count || 0,
      synthetic_pnl_count: bucket.synthetic_pnl_count || 0,
      unrecognized_pnl_count: bucket.unrecognized_pnl_count || 0
    });
  }

  function pnlCurvePointsForPeriod(account, period) {
    if (!account) return [];
    if (!TRAILING_PNL_DAYS[period]) {
      var periodRows = Array.isArray(account[period]) ? account[period] : [];
      return periodRows
        .filter(function (row) {
          return row && !isMissing(row.cum_net);
        })
        .sort(function (a, b) {
          return String(a.period).localeCompare(String(b.period));
        })
        .map(function (row) {
          return { label: row.period, value: Number(row.cum_net) };
        });
    }
    var bucket = account[period] || {};
    var lastTs = Number((account.summary || {}).last_event_ts);
    if (!isFinite(lastTs)) return [];
    var cutoff = lastTs - TRAILING_PNL_DAYS[period] * MS_PER_DAY;
    var rows = (Array.isArray(account.daily) ? account.daily : []).filter(function (row) {
      var dayStart = Date.parse(String(row.period || "") + "T00:00:00Z");
      return isFinite(dayStart) && dayStart + MS_PER_DAY > cutoff && dayStart <= lastTs;
    }).slice().sort(function (a, b) {
      return String(a.period).localeCompare(String(b.period));
    });
    if (!rows.length) return [];

    // Daily buckets are complete UTC days. Reconcile the first (possibly partial)
    // day to the exact trailing-window total produced from fill timestamps.
    var laterNet = rows.slice(1).reduce(function (sum, row) {
      return sum + Number(row.net || 0);
    }, 0);
    var cumulative = 0;
    return rows.map(function (row, index) {
      var net = index === 0
        ? Number(bucket.net || 0) - laterNet
        : Number(row.net || 0);
      cumulative += net;
      return { label: row.period, value: cumulative };
    });
  }

  var SEARCHABLE_FIELDS = ["positions", "open_orders", "market", "trailing", "forager", "unstuck"];

  // bot 为一条快照消息（含 exchange/user/payload）。
  function botMatchesSearch(bot, query) {
    var normalized = String(query === undefined || query === null ? "" : query).trim().toLocaleLowerCase();
    if (!normalized) return true;
    var payload = (bot && bot.payload) || {};
    var meta = payload.meta || {};
    var values = [bot && bot.exchange, bot && bot.user, meta.exchange, meta.user];
    for (var index = 0; index < SEARCHABLE_FIELDS.length; index += 1) {
      var data = payload[SEARCHABLE_FIELDS[index]];
      if (data && typeof data === "object") values.push.apply(values, Object.keys(data));
    }
    for (var valueIndex = 0; valueIndex < values.length; valueIndex += 1) {
      var value = values[valueIndex];
      if (value === null || value === undefined) continue;
      if (String(value).toLocaleLowerCase().indexOf(normalized) >= 0) return true;
    }
    return false;
  }

  function filterBots(bots, query, statusFilter) {
    var status = VALID_STATUSES.indexOf(statusFilter) >= 0 ? statusFilter : "all";
    return (bots || []).filter(function (bot) {
      if (!bot) return false;
      var botStatus = relayStatusOf(bot.relay && bot.relay.status);
      return botMatchesSearch(bot, query) && (status === "all" || botStatus === status);
    });
  }

  function countBotsByStatus(bots) {
    var counts = { all: (bots || []).length, active: 0, stale: 0, offline: 0 };
    (bots || []).forEach(function (bot) {
      if (!bot) return;
      counts[relayStatusOf(bot.relay && bot.relay.status)] += 1;
    });
    return counts;
  }

  function positionCounts(payload) {
    var counts = { long: 0, short: 0 };
    var positions = (payload && payload.positions) || {};
    Object.keys(positions).forEach(function (symbol) {
      var sides = positions[symbol] || {};
      if (Number((sides.long && sides.long.size) || 0)) counts.long += 1;
      if (Number((sides.short && sides.short.size) || 0)) counts.short += 1;
    });
    return counts;
  }

  function activePositionRows(payload) {
    var positions = (payload && payload.positions) || {};
    var rows = [];
    Object.keys(positions).forEach(function (symbol) {
      ["long", "short"].forEach(function (pside) {
        var side = positions[symbol] && positions[symbol][pside];
        if (!side || !Number(side.size)) return;
        rows.push({ symbol: symbol, pside: pside, side: side });
      });
    });
    rows.sort(function (a, b) {
      return Math.abs(Number(b.side.wallet_exposure || 0)) - Math.abs(Number(a.side.wallet_exposure || 0));
    });
    return rows;
  }

  function openOrderRows(payload) {
    var openOrders = (payload && payload.open_orders) || {};
    var rows = [];
    Object.keys(openOrders).forEach(function (symbol) {
      var orders = openOrders[symbol];
      if (!Array.isArray(orders)) return;
      orders.forEach(function (order) {
        rows.push({
          symbol: symbol,
          side: order.order_side || order.side || "",
          positionSide: order.position_side || "",
          qty: order.qty === undefined ? order.quantity : order.qty,
          price: order.price
        });
      });
    });
    return rows;
  }

  function marketSymbols(payload) {
    var market = (payload && payload.market) || {};
    return Object.keys(market).sort();
  }

  function focusFirst(items, symbolOf, focusSymbol) {
    if (!focusSymbol) return items;
    var focused = [];
    var others = [];
    items.forEach(function (item) {
      (symbolOf(item) === focusSymbol ? focused : others).push(item);
    });
    return focused.concat(others);
  }

  function hslSummary(hsl) {
    var counts = (hsl && hsl.counts) || {};
    return "HSL " + (hsl && hsl.signal_mode ? hsl.signal_mode : "-")
      + " · " + (hsl && hsl.observation_status ? hsl.observation_status : "-")
      + " · GREEN " + (counts.green || 0)
      + " / RED " + (counts.red || 0)
      + " / inactive " + (counts.inactive || 0)
      + " / unavailable " + (counts.unavailable || 0)
      + " / estimated " + (counts.estimated || 0);
  }

  function hslScopeStatus(scope) {
    if (!scope) return PLACEHOLDER;
    return scope.action || scope.tier || scope.availability || PLACEHOLDER;
  }

  /* ========================== 快照与消息合并 ========================== */

  // 事件去重键：history 消息没有 seq，用 ts/kind/seq/stream/symbol 组合判定重复。
  function eventKeyOf(message) {
    return [
      message && message.ts,
      message && message.kind,
      message && message.seq === undefined ? "" : message.seq,
      message && message.stream === undefined ? "" : message.stream,
      message && message.symbol === undefined ? "" : message.symbol
    ].join("|");
  }

  function botKeyOf(message) {
    return String(message && message.exchange) + "/" + String(message && message.user);
  }

  function seqOf(message) {
    return Number((message && message.seq) || 0);
  }

  function tsOf(message) {
    return Number((message && message.ts) || 0);
  }

  // 仅接受更新的快照，避免 HTTP 旧快照覆盖 WS 新数据。
  function isNewerSnapshot(existing, incoming) {
    if (!existing) return true;
    var existingSeq = seqOf(existing);
    var incomingSeq = seqOf(incoming);
    if (existingSeq !== incomingSeq) return incomingSeq > existingSeq;
    return tsOf(incoming) >= tsOf(existing);
  }

  function emptyBotEntry(nowMs) {
    return {
      snapshot: null,
      seq: 0,
      recentEvents: [],
      lastMessageTs: Number(nowMs) || 0,
      firstSeenAtMs: Number(nowMs) || 0
    };
  }

  function entryWithSnapshot(entry, snapshot, nowMs) {
    return {
      snapshot: snapshot,
      seq: seqOf(snapshot) || entry.seq,
      recentEvents: entry.recentEvents,
      lastMessageTs: tsOf(snapshot) || entry.lastMessageTs,
      firstSeenAtMs: entry.firstSeenAtMs
    };
  }

  // 合并 snapshot / snapshot_bundle。bundle 未包含且不比 bundle 更新的 bot 视为已下线剔除。
  function mergeSnapshots(bots, message, nowMs) {
    if (!message) return bots;
    var incoming = [];
    if (message.type === "snapshot_bundle" && Array.isArray(message.bots)) incoming = message.bots;
    else if (message.type === "snapshot") incoming = [message];
    if (!incoming.length) return bots;

    var next = new Map(bots);
    var bundleTs = tsOf(message);
    var bundleKeys = {};
    incoming.forEach(function (snapshot) {
      if (!snapshot || !snapshot.exchange || !snapshot.user) return;
      var key = botKeyOf(snapshot);
      bundleKeys[key] = true;
      var existing = next.get(key);
      if (existing && !isNewerSnapshot(existing.snapshot, snapshot)) return;
      next.set(key, entryWithSnapshot(existing || emptyBotEntry(nowMs), snapshot, nowMs));
    });

    if (message.type === "snapshot_bundle") {
      Array.from(next.keys()).forEach(function (key) {
        if (bundleKeys[key]) return;
        var entry = next.get(key);
        if (tsOf(entry.snapshot) < bundleTs) next.delete(key);
      });
    }
    return next;
  }

  // 追加事件：过期（seq 不大于已见最大 seq）或重复的一律丢弃，列表有界。
  function mergeEvent(bots, message) {
    if (!message || !message.exchange || !message.user) return bots;
    var key = botKeyOf(message);
    var bot = bots.get(key);
    if (!bot) return bots;
    var seq = seqOf(message);
    if (seq > 0 && bot.seq > 0 && seq <= bot.seq) return bots;
    var eventKey = eventKeyOf(message);
    if (bot.recentEvents.some(function (event) { return eventKeyOf(event) === eventKey; })) return bots;

    var recentEvents = [message].concat(bot.recentEvents).slice(0, MAX_RECENT_EVENTS);
    var next = new Map(bots);
    next.set(key, {
      snapshot: bot.snapshot,
      seq: seq > 0 ? seq : bot.seq,
      recentEvents: recentEvents,
      lastMessageTs: tsOf(message) || bot.lastMessageTs,
      firstSeenAtMs: bot.firstSeenAtMs
    });
    return next;
  }

  /* ============================== 路由 ============================== */

  // 纯函数：由 location.search 解析视图状态，便于单测。
  function routeFromSearch(search) {
    var params = new URLSearchParams(search || "");
    var view = params.get("view") === "settings" ? "settings" : "overview";
    var botKey = params.get("bot") || "";
    if (botKey && view === "overview") view = "detail";
    var status = params.get("status");
    return {
      view: view,
      botKey: botKey,
      symbol: params.get("symbol") || "",
      searchTerm: params.get("q") || "",
      statusFilter: VALID_STATUSES.indexOf(status) >= 0 ? status : "all"
    };
  }

  // 纯函数：把视图状态写回查询串，保留总览的搜索与筛选上下文。
  function routeQuery(route) {
    var params = new URLSearchParams();
    if (route.view === "settings") params.set("view", "settings");
    if (route.view === "detail" && route.botKey) params.set("bot", route.botKey);
    if (route.symbol) params.set("symbol", route.symbol);
    if (route.searchTerm) params.set("q", route.searchTerm);
    if (route.statusFilter && route.statusFilter !== "all") params.set("status", route.statusFilter);
    return params.toString();
  }

  /* ====================== 供 node --test 加载的导出 ====================== */

  // 登录请求体构造（纯函数，便于 node 冒烟回归记住我参数契约）
  function loginPayload(username, password, remember) {
    return { username: String(username || ""), password: String(password || ""), remember: remember === true };
  }

  global.PassivbotMonitor = {
    loginPayload: loginPayload,
    PLACEHOLDER: PLACEHOLDER,
    STALE_HINT_MS: STALE_HINT_MS,
    MAX_RECENT_EVENTS: MAX_RECENT_EVENTS,
    LANGUAGE_STORAGE_KEY: LANGUAGE_STORAGE_KEY,
    FALLBACK_LANGUAGE: FALLBACK_LANGUAGE,
    VALID_STATUSES: VALID_STATUSES,
    TRANSLATIONS: TRANSLATIONS,
    translate: translate,
    resolveLanguage: resolveLanguage,
    lookupKey: lookupKey,
    isMissing: isMissing,
    formatPrice: formatPrice,
    formatNumber: formatNumber,
    formatRatioPercent: formatRatioPercent,
    formatMoney: formatMoney,
    formatAgeMs: formatAgeMs,
    formatAgeFromTs: formatAgeFromTs,
    formatClockTime: formatClockTime,
    formatDateOnly: formatDateOnly,
    formatUptime: formatUptime,
    formatRelativeTime: formatRelativeTime,
    formatSigned: formatSigned,
    formatVolumeBreakdown: formatVolumeBreakdown,
    signedToneClass: signedToneClass,
    shortSymbol: shortSymbol,
    fmtCompact: fmtCompact,
    compactEntries: compactEntries,
    summarizeEvent: summarizeEvent,
    hslSummary: hslSummary,
    hslScopeStatus: hslScopeStatus,
    relayStatusOf: relayStatusOf,
    relayHealthAvailable: relayHealthAvailable,
    isConnectionStale: isConnectionStale,
    pnlSummaryForPeriod: pnlSummaryForPeriod,
    pnlCurvePointsForPeriod: pnlCurvePointsForPeriod,
    botMatchesSearch: botMatchesSearch,
    filterBots: filterBots,
    countBotsByStatus: countBotsByStatus,
    positionCounts: positionCounts,
    activePositionRows: activePositionRows,
    openOrderRows: openOrderRows,
    eventKeyOf: eventKeyOf,
    botKeyOf: botKeyOf,
    isNewerSnapshot: isNewerSnapshot,
    emptyBotEntry: emptyBotEntry,
    mergeSnapshots: mergeSnapshots,
    mergeEvent: mergeEvent,
    routeFromSearch: routeFromSearch,
    routeQuery: routeQuery
  };

  // 纯逻辑测试环境没有 document，导出后直接结束。
  if (!global.document) return;

  /* ============================== 应用 ============================== */

  var store = {
    bots: new Map(),
    connectionState: "connecting",
    lastUpdateTs: null,
    snapshotLoading: true,
    snapshotError: false,
    language: FALLBACK_LANGUAGE,
    ws: null,
    reconnectTimer: null,
    reconnectAttempt: 0,
    snapshotTimer: null,
    healthTimer: null,
    healthInFlight: false,
    relayAvailable: null,
    clockTimer: null,
    renderHandle: null,
    pnlPeriodsLanguage: null,
    pnl: {
      key: null,
      data: null,
      error: null,
      period: "daily",
      fetchedAt: null,
      inFlight: false
    },
    fills: {
      key: null,
      data: null,
      error: null,
      fetchedAt: null,
      inFlight: false
    },
    branding: null
  };

  var route = routeFromSearch(global.location.search);

  var els = {};

  var PNL_PERIODS = [
    { id: "daily", label: "pnl.daily" },
    { id: "weekly", label: "pnl.weekly" },
    { id: "monthly", label: "pnl.monthly" },
    { id: "trailing_60d", label: "pnl.d60" },
    { id: "trailing_90d", label: "pnl.d90" },
    { id: "trailing_180d", label: "pnl.d180" },
    { id: "trailing_365d", label: "pnl.year" }
  ];
  var PNL_TRAILING_PERIODS = ["trailing_60d", "trailing_90d", "trailing_180d", "trailing_365d"];
  var PNL_ROW_LIMITS = {
    daily: 90,
    weekly: 52,
    monthly: 36,
    trailing_60d: 1,
    trailing_90d: 1,
    trailing_180d: 1,
    trailing_365d: 1
  };
  var PNL_SYMBOL_LIMIT = 30;
  var STATUS_FILTERS = [
    { id: "all", label: "status.all" },
    { id: "active", label: "status.active" },
    { id: "stale", label: "status.stale" },
    { id: "offline", label: "status.offline" }
  ];

  function t(key, vars) {
    return translate(store.language, key, vars);
  }

  function cacheElements() {
    var ids = [
      "brand-mark", "brand-strong", "brand-small",
      "connection-bar", "connection-relay", "connection-text", "connection-retry", "connection-update",
      "language-toggle", "language-select", "settings-origin",
      "login-gate", "login-title", "login-form", "login-username", "login-password", "login-remember", "login-error", "logout-button", "login-submit",
      "coin-search", "coin-load", "coin-copy", "coin-picker-status", "coin-picker-results", "coin-picker-selected", "coin-picker-count",
      "container-manager-status", "container-manager-message", "container-list",
      "notify-status", "notify-message", "notify-form", "notify-summary", "notify-save", "notify-test",
      "notify-smtp-host", "notify-smtp-port", "notify-smtp-user", "notify-smtp-password", "notify-sender",
      "notify-security", "notify-recipients", "notify-max-hour",
      "notify-price-enabled", "notify-price-pct", "notify-price-window", "notify-price-cooldown", "notify-price-direction",
      "notify-upnl-enabled", "notify-upnl-quote", "notify-upnl-cooldown", "notify-upnl-direction",
      "notify-stop-enabled", "notify-stop-cooldown",
      "view-overview", "view-detail", "view-settings",
      "overview-title", "overview-summary", "bot-search", "status-filters",
      "overview-error", "bot-grid", "overview-empty", "overview-empty-title", "overview-empty-hint",
      "detail-body", "detail-missing", "detail-exchange", "detail-user", "detail-status",
      "detail-subtitle", "detail-switch-wrap", "detail-switch", "detail-metrics",
      "positions-body", "positions-count", "orders-body", "orders-count",
      "pnl-meta", "pnl-baseline", "pnl-periods", "pnl-summary-cards", "pnl-curve",
      "pnl-period-body", "pnl-symbols-body",
      "fills-body", "fills-count", "fills-meta",
      "focus-select", "focus-clear", "focus-label", "focus-details",
      "market-body", "market-count", "ticks-body", "ticks-count",
      "trailing-count", "trailing-list", "forager-details", "unstuck-details",
      "events-count", "events-list",
      "empty-state-template"
    ];
    ids.forEach(function (id) {
      var key = id.replace(/-([a-z])/g, function (match, letter) { return letter.toUpperCase(); });
      els[key] = global.document.getElementById(id);
    });
  }

  /* ------------------------------ 通用渲染 ------------------------------ */

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cellHtml(label, value, extraClass) {
    var classes = extraClass ? " class=\"" + extraClass + "\"" : "";
    return "<td" + classes + " data-label=\"" + escapeHtml(label) + "\">" + escapeHtml(value) + "</td>";
  }

  function rowEmpty(colspan, message) {
    return "<tr><td colspan=\"" + colspan + "\"><div class=\"empty-state\">" + escapeHtml(message) + "</div></td></tr>";
  }

  function emptyNode(message) {
    var node = global.document.createElement("div");
    node.className = "empty-state";
    node.textContent = message || t("common.noData");
    return node;
  }

  function fillList(container, nodes) {
    container.innerHTML = "";
    if (!nodes.length) {
      container.appendChild(emptyNode());
      return;
    }
    nodes.forEach(function (node) { container.appendChild(node); });
  }

  function setPill(element, text, tone) {
    element.textContent = text;
    element.className = "pill" + (tone ? " " + tone : "");
  }

  function requestRender() {
    if (store.renderHandle !== null) return;
    var schedule = global.requestAnimationFrame || function (callback) { return global.setTimeout(callback, 16); };
    store.renderHandle = schedule(function () {
      store.renderHandle = null;
      render();
    });
  }

  function applyStaticTranslations() {
    var scope = global.document;
    Array.prototype.forEach.call(scope.querySelectorAll("[data-i18n]"), function (node) {
      node.textContent = t(node.getAttribute("data-i18n"));
    });
    Array.prototype.forEach.call(scope.querySelectorAll("[data-i18n-placeholder]"), function (node) {
      node.setAttribute("placeholder", t(node.getAttribute("data-i18n-placeholder")));
    });
    Array.prototype.forEach.call(scope.querySelectorAll("[data-i18n-aria-label]"), function (node) {
      node.setAttribute("aria-label", t(node.getAttribute("data-i18n-aria-label")));
    });
  }

  function setRoute(patch, mode) {
    route = Object.assign({}, route, patch);
    var query = routeQuery(route);
    var url = "/dashboard" + (query ? "?" + query : "");
    if (mode === "push") global.history.pushState(null, "", url);
    else global.history.replaceState(null, "", url);
    requestRender();
  }

  function render() {
    applyStaticTranslations();
    global.document.documentElement.lang = store.language;
    els.languageToggle.textContent = store.language === "zh-CN" ? "EN" : "中文";
    renderNav();
    renderConnection();
    els.viewOverview.hidden = route.view !== "overview";
    els.viewDetail.hidden = route.view !== "detail";
    els.viewSettings.hidden = route.view !== "settings";
    if (route.view === "overview") renderOverview();
    else if (route.view === "detail") renderDetail();
    else renderSettings();
    applyBranding();
  }

  function renderNav() {
    Array.prototype.forEach.call(global.document.querySelectorAll(".nav-link"), function (node) {
      var target = node.getAttribute("data-action");
      var active = (target === "nav-overview" && route.view !== "settings")
        || (target === "nav-settings" && route.view === "settings");
      node.classList.toggle("is-active", active);
    });
  }

  function renderConnection() {
    var state = store.connectionState;
    els.connectionRelay.textContent = store.relayAvailable === null
      ? t("connection.relayChecking")
      : t(store.relayAvailable ? "connection.relayHealthy" : "connection.relayUnavailable");
    els.connectionRelay.dataset.state = store.relayAvailable === null
      ? "connecting"
      : (store.relayAvailable ? "connected" : "disconnected");
    var text;
    if (state === "connected") {
      var stale = isConnectionStale(state, store.lastUpdateTs, Date.now());
      els.connectionBar.dataset.state = stale ? "stale" : "connected";
      text = stale ? t("connection.staleHint") : t("connection.wsConnected");
    } else if (state === "connecting" || state === "reconnecting") {
      els.connectionBar.dataset.state = "reconnecting";
      text = t("connection.reconnecting");
    } else {
      els.connectionBar.dataset.state = "disconnected";
      text = t("connection.wsDisconnected");
    }
    els.connectionText.textContent = text;
    els.connectionRetry.hidden = state !== "disconnected";
    els.connectionUpdate.textContent = t("connection.lastUpdate") + ": "
      + formatRelativeTime(Date.now(), store.lastUpdateTs, t);
  }

  /* ------------------------------ 总览视图 ------------------------------ */

  function snapshotList() {
    var list = [];
    store.bots.forEach(function (entry, key) {
      if (entry.snapshot) list.push({ key: key, entry: entry, snapshot: entry.snapshot });
    });
    list.sort(function (a, b) {
      var firstA = Number(a.entry.firstSeenAtMs || 0);
      var firstB = Number(b.entry.firstSeenAtMs || 0);
      if (firstA !== firstB) return firstA - firstB;
      return a.key.localeCompare(b.key);
    });
    return list;
  }

  function renderOverview() {
    var list = snapshotList();
    var snapshots = list.map(function (item) { return item.snapshot; });
    var counts = countBotsByStatus(snapshots);
    var filtered = filterBots(snapshots, route.searchTerm, route.statusFilter);

    els.overviewTitle.textContent = t("bot.overview");
    els.overviewSummary.textContent = [
      counts.active + " " + t("status.active"),
      counts.stale ? counts.stale + " " + t("status.stale") : null,
      counts.offline ? counts.offline + " " + t("status.offline") : null,
      t("bot.botCount", { count: filtered.length })
    ].filter(Boolean).join(" · ");

    renderStatusFilters(counts, snapshots.length);
    syncSearchInput();

    var hasSnapshotError = store.snapshotError && snapshots.length === 0;
    els.overviewError.hidden = !hasSnapshotError;
    els.botGrid.hidden = hasSnapshotError;
    els.botGrid.innerHTML = "";

    if (hasSnapshotError) {
      els.overviewEmpty.hidden = true;
      return;
    }
    if (filtered.length) {
      els.overviewEmpty.hidden = true;
      filtered.forEach(function (snapshot) {
        els.botGrid.appendChild(buildBotCard(snapshot));
      });
      return;
    }

    els.overviewEmpty.hidden = false;
    var filteredOut = Boolean(route.searchTerm) || route.statusFilter !== "all";
    if (store.snapshotLoading && !snapshots.length) {
      els.overviewEmptyTitle.textContent = t("common.loading");
      els.overviewEmptyHint.textContent = "";
    } else {
      els.overviewEmptyTitle.textContent = t("bot.noBots");
      els.overviewEmptyHint.textContent = filteredOut ? t("dashboard.adjustFilters") : t("dashboard.noBotsHint");
    }
  }

  function syncSearchInput() {
    if (global.document.activeElement === els.botSearch) return;
    if (els.botSearch.value !== route.searchTerm) els.botSearch.value = route.searchTerm;
  }

  function renderStatusFilters(counts, total) {
    var html = STATUS_FILTERS.map(function (filter) {
      var pressed = route.statusFilter === filter.id;
      return "<button type=\"button\" class=\"filter-pill\" data-status=\"" + filter.id + "\""
        + " aria-pressed=\"" + (pressed ? "true" : "false") + "\">"
        + "<span class=\"dot\" aria-hidden=\"true\"></span>"
        + "<span>" + escapeHtml(t(filter.label)) + "</span>"
        + "<span class=\"count\">" + escapeHtml(String(counts[filter.id] || 0)) + "</span>"
        + "</button>";
    }).join("");
    if (els.statusFilters.dataset.total !== String(total)) {
      els.statusFilters.dataset.total = String(total);
    }
    els.statusFilters.innerHTML = html;
  }

  function buildBotCard(snapshot) {
    var key = botKeyOf(snapshot);
    var payload = snapshot.payload || {};
    var meta = payload.meta || {};
    var health = payload.health || {};
    var account = payload.account || {};
    var counts = positionCounts(payload);
    var status = relayStatusOf(snapshot.relay && snapshot.relay.status);
    var totalPositions = counts.long + counts.short;

    var card = global.document.createElement("button");
    card.type = "button";
    card.className = "bot-card";
    card.setAttribute("data-bot-key", key);
    card.innerHTML = ""
      + "<div class=\"bot-card-head\">"
      + "  <div>"
      + "    <p class=\"bot-card-exchange\">" + escapeHtml(meta.exchange || t("common.unknown")) + "</p>"
      + "    <p class=\"bot-card-name\">" + escapeHtml(meta.user || key) + "</p>"
      + "  </div>"
      + "  <span class=\"pill " + statusToneClass(status) + "\">" + escapeHtml(t("status." + status)) + "</span>"
      + "</div>"
      + "<div class=\"bot-card-metrics\">"
      + "  <div class=\"metric-card\"><p class=\"label\">" + escapeHtml(t("bot.equity")) + "</p>"
      + "    <p class=\"value\">" + escapeHtml(formatMoney(isMissing(account.equity) ? health.equity : account.equity, store.language)) + "</p></div>"
      + "  <div class=\"metric-card\"><p class=\"label\">" + escapeHtml(t("bot.positions")) + "</p>"
      + "    <p class=\"value\">" + escapeHtml("L " + counts.long + " / S " + counts.short) + "</p></div>"
      + "</div>"
      + "<p class=\"bot-card-foot\">"
      + "  <span>" + escapeHtml(t("bot.uptime") + " " + formatUptime(health.uptime_ms, t)) + "</span>"
      + "  <span class=\"mono\">" + escapeHtml(formatClockTime(snapshot.ts, store.language)) + "</span>"
      + "</p>";
    card.setAttribute("aria-label", (meta.user || key) + " · " + t("bot.positions") + " " + totalPositions);
    return card;
  }

  /* ------------------------------ 详情视图 ------------------------------ */

  function effectiveFocusSymbol(payload) {
    var symbols = marketSymbols(payload);
    var positions = (payload && payload.positions) || {};
    if (route.symbol && (symbols.indexOf(route.symbol) >= 0 || positions[route.symbol])) return route.symbol;
    var rows = activePositionRows(payload);
    if (rows.length) return rows[0].symbol;
    return symbols[0] || "";
  }

  function focusSelectOptions(payload) {
    var symbols = marketSymbols(payload);
    var positionSymbols = Object.keys(((payload && payload.positions) || {})).sort();
    var merged = symbols.slice();
    positionSymbols.forEach(function (symbol) {
      if (merged.indexOf(symbol) < 0) merged.push(symbol);
    });
    merged.sort();
    return { symbols: merged, positionSymbols: positionSymbols };
  }

  function renderDetail() {
    var entry = route.botKey ? store.bots.get(route.botKey) : null;
    var snapshot = entry ? entry.snapshot : null;
    if (!snapshot) {
      els.detailBody.hidden = true;
      els.detailMissing.hidden = false;
      return;
    }
    els.detailMissing.hidden = true;
    els.detailBody.hidden = false;

    var payload = snapshot.payload || {};
    var meta = payload.meta || {};
    var health = payload.health || {};
    var account = payload.account || {};
    var status = relayStatusOf(snapshot.relay && snapshot.relay.status);
    var focusSymbol = effectiveFocusSymbol(payload);

    els.detailExchange.textContent = meta.exchange || t("common.unknown");
    els.detailUser.textContent = meta.user || route.botKey;
    setPill(els.detailStatus, t("status." + status), statusToneClass(status));
    els.detailSubtitle.textContent = [
      t("bot.lastUpdate") + " " + formatAgeFromTs(snapshot.ts, Date.now()),
      formatClockTime(snapshot.ts, store.language),
      "loop " + formatNumber(health.last_loop_duration_ms, 0) + "ms"
    ].join(" · ");

    renderBotSwitcher();
    renderDetailMetrics(payload, focusSymbol);
    renderPositions(payload, focusSymbol);
    renderOrders(payload);
    renderPnl();
    renderFills();
    renderFocusSelector(payload);
    renderFocusPanel(payload, focusSymbol);
    renderMarket(payload, focusSymbol);
    renderTicks(payload, focusSymbol);
    renderTrailing(payload, focusSymbol);
    renderForager(payload);
    renderUnstuck(payload);
    renderEvents(entry, focusSymbol);
  }

  function renderBotSwitcher() {
    var list = snapshotList();
    els.detailSwitchWrap.hidden = list.length <= 1;
    if (list.length <= 1) {
      els.detailSwitch.innerHTML = "";
      return;
    }
    var html = list.map(function (item) {
      var meta = (item.snapshot.payload || {}).meta || {};
      var label = (meta.exchange || t("common.unknown")) + " / " + (meta.user || item.key);
      return "<option value=\"" + escapeHtml(item.key) + "\">" + escapeHtml(label) + "</option>";
    }).join("");
    if (els.detailSwitch.dataset.options !== html) {
      els.detailSwitch.dataset.options = html;
      els.detailSwitch.innerHTML = html;
    }
    if (els.detailSwitch.value !== route.botKey) els.detailSwitch.value = route.botKey;
  }

  function renderDetailMetrics(payload, focusSymbol) {
    var account = payload.account || {};
    var health = payload.health || {};
    var hsl = payload.hsl || {};
    var rows = [
      [t("bot.equity"), formatMoney(isMissing(account.equity) ? health.equity : account.equity, store.language), ""],
      [t("bot.balance"), formatMoney(account.balance_raw, store.language), ""],
      [t("bot.uptime"), formatUptime(health.uptime_ms, t), ""],
      [t("bot.loopTime"), isMissing(health.last_loop_duration_ms) ? PLACEHOLDER : formatNumber(health.last_loop_duration_ms, 0) + "ms", ""],
      [t("bot.hsl"), hslSummary(hsl), ""],
      [t("bot.orders"), formatNumber(health.orders_placed, 0) + " / " + formatNumber(health.orders_cancelled, 0), ""]
    ];
    void focusSymbol;
    els.detailMetrics.innerHTML = rows.map(function (row) {
      return "<article class=\"metric-card\"><p class=\"label\">" + escapeHtml(row[0]) + "</p>"
        + "<p class=\"value " + row[2] + "\">" + escapeHtml(row[1]) + "</p></article>";
    }).join("");
  }

  function renderPositions(payload, focusSymbol) {
    var rows = activePositionRows(payload);
    els.positionsCount.textContent = String(rows.length);
    if (!rows.length) {
      els.positionsBody.innerHTML = rowEmpty(7, t("bot.noOpenPositions"));
      return;
    }
    var ordered = focusFirst(rows, function (row) { return row.symbol; }, focusSymbol);
    els.positionsBody.innerHTML = ordered.map(function (row) {
      var sideTone = row.pside === "long" ? "is-ok" : "is-bad";
      var sideLabel = row.pside === "long" ? t("position.long") : t("position.short");
      return "<tr class=\"is-clickable" + (row.symbol === focusSymbol ? " is-focus" : "") + "\" data-symbol=\"" + escapeHtml(row.symbol) + "\">"
        + cellHtml(t("position.symbol"), shortSymbol(row.symbol))
        + "<td data-label=\"" + escapeHtml(t("position.side")) + "\"><span class=\"pill " + sideTone + "\">" + escapeHtml(sideLabel) + "</span></td>"
        + cellHtml(t("position.size"), formatNumber(row.side.size, 6), "num")
        + cellHtml(t("position.price"), formatPrice(row.side.price), "num")
        + cellHtml(t("position.unrealizedPnl"), formatSigned(row.side.upnl, 2), "num " + signedToneClass(row.side.upnl))
        + cellHtml(t("position.walletExposure"), formatRatioPercent(row.side.wallet_exposure, 2), "num")
        + cellHtml(t("position.notional"), notionalText(row.side.size, row.side.price, row.symbol), "num")
        + "</tr>";
    }).join("");
  }

  function renderOrders(payload) {
    var rows = openOrderRows(payload);
    els.ordersCount.textContent = String(rows.length);
    if (!rows.length) {
      els.ordersBody.innerHTML = rowEmpty(5, t("bot.noActiveOrders"));
      return;
    }
    els.ordersBody.innerHTML = rows.map(function (row) {
      var sideLabel = row.side === "buy" ? t("order.buy") : row.side === "sell" ? t("order.sell") : (row.side || PLACEHOLDER);
      var tone = row.side === "buy" ? "is-ok" : row.side === "sell" ? "is-bad" : "";
      return "<tr>"
        + cellHtml(t("position.symbol"), shortSymbol(row.symbol))
        + "<td data-label=\"" + escapeHtml(t("position.side")) + "\"><span class=\"pill " + tone + "\">" + escapeHtml(sideLabel) + "</span></td>"
        + cellHtml(t("position.size"), formatNumber(row.qty, 6), "num")
        + cellHtml(t("position.price"), formatPrice(row.price), "num")
        + cellHtml(t("position.notional"), notionalText(row.qty, row.price, row.symbol), "num")
        + "</tr>";
    }).join("");
  }

  function renderFocusSelector(payload) {
    var options = focusSelectOptions(payload);
    var html = "<option value=\"\">" + escapeHtml(t("focus.auto")) + "</option>"
      + options.symbols.map(function (symbol) {
        var star = options.positionSymbols.indexOf(symbol) >= 0 ? " \u2605" : "";
        return "<option value=\"" + escapeHtml(symbol) + "\">" + escapeHtml(symbol) + star + "</option>";
      }).join("");
    if (els.focusSelect.dataset.options !== html) {
      els.focusSelect.dataset.options = html;
      els.focusSelect.innerHTML = html;
    }
    var wanted = options.symbols.indexOf(route.symbol) >= 0 ? route.symbol : "";
    if (els.focusSelect.value !== wanted) els.focusSelect.value = wanted;
    els.focusClear.hidden = !route.symbol;
  }

  function renderFocusPanel(payload, focusSymbol) {
    els.focusLabel.textContent = focusSymbol ? shortSymbol(focusSymbol) : t("focus.auto");
    if (!focusSymbol) {
      fillList(els.focusDetails, []);
      return;
    }
    var market = ((payload.market || {})[focusSymbol]) || {};
    var position = ((payload.positions || {})[focusSymbol]) || {};
    var long = position.long || {};
    var short = position.short || {};
    var rows = [
      [t("focus.lastPrice"), formatPrice(market.last_price) + " (" + formatAgeFromTs(market.last_price_ts_ms, Date.now()) + ")"],
      [t("market.tradable"), isMissing(market.tradable) ? PLACEHOLDER : (market.tradable ? t("common.yes") : t("common.no"))],
      [t("position.long"), formatNumber(long.size, 6) + " @ " + formatPrice(long.price) + " · WE " + formatRatioPercent(long.wallet_exposure, 2) + " · uPnL " + formatSigned(long.upnl, 2)],
      [t("position.short"), formatNumber(short.size, 6) + " @ " + formatPrice(short.price) + " · WE " + formatRatioPercent(short.wallet_exposure, 2) + " · uPnL " + formatSigned(short.upnl, 2)],
      [t("market.emaBands"), "lo " + formatPrice((market.ema_bands || {}).long && market.ema_bands.long.lower) + " · hi " + formatPrice((market.ema_bands || {}).long && market.ema_bands.long.upper)],
      [t("focus.approvals"), "L " + (market.approved && market.approved.long ? t("common.yes") : t("common.no"))
        + " · S " + (market.approved && market.approved.short ? t("common.yes") : t("common.no"))]
    ];
    fillList(els.focusDetails, rows.map(function (row) {
      var node = global.document.createElement("div");
      node.className = "detail-row";
      node.innerHTML = "<p class=\"headline\"><span>" + escapeHtml(row[0]) + "</span></p>"
        + "<p class=\"subline mono\">" + escapeHtml(row[1]) + "</p>";
      return node;
    }));
  }

  function marketRows(payload) {
    var market = (payload && payload.market) || {};
    var positions = (payload && payload.positions) || {};
    var rows = Object.keys(market).map(function (symbol) {
      return { symbol: symbol, data: market[symbol] || {}, position: positions[symbol] || null };
    });
    rows.sort(function (a, b) {
      var hasA = a.position ? 1 : 0;
      var hasB = b.position ? 1 : 0;
      if (hasA !== hasB) return hasB - hasA;
      return Number(b.data.last_price_ts_ms || 0) - Number(a.data.last_price_ts_ms || 0);
    });
    return rows;
  }

  function renderMarket(payload, focusSymbol) {
    var rows = marketRows(payload).slice(0, MAX_MARKET_ROWS);
    els.marketCount.textContent = t("bot.symbolCount", { count: rows.length });
    if (!rows.length) {
      els.marketBody.innerHTML = rowEmpty(6, t("common.noData"));
      return;
    }
    els.marketBody.innerHTML = rows.map(function (row) {
      var data = row.data;
      var emaLong = (data.ema_bands || {}).long || {};
      var bands = isMissing(emaLong.lower) || isMissing(emaLong.upper)
        ? PLACEHOLDER
        : formatPrice(emaLong.lower) + " - " + formatPrice(emaLong.upper);
      var approvals = (data.approved || {});
      return "<tr class=\"is-clickable" + (row.symbol === focusSymbol ? " is-focus" : "") + "\" data-symbol=\"" + escapeHtml(row.symbol) + "\">"
        + cellHtml(t("position.symbol"), shortSymbol(row.symbol))
        + cellHtml(t("market.price"), formatPrice(data.last_price), "num")
        + cellHtml(t("market.age"), formatAgeFromTs(data.last_price_ts_ms, Date.now()), "num")
        + cellHtml(t("market.tradable"), isMissing(data.tradable) ? PLACEHOLDER : (data.tradable ? t("common.yes") : t("common.no")))
        + cellHtml(t("focus.approvals"), "L " + (approvals.long ? "\u2713" : "\u2717") + " · S " + (approvals.short ? "\u2713" : "\u2717"))
        + cellHtml(t("market.emaBands"), bands, "num")
        + "</tr>";
    }).join("");
  }

  function tickRows(payload, focusSymbol) {
    var market = (payload && payload.market) || {};
    var rows = Object.keys(market)
      .filter(function (symbol) { return !isMissing(market[symbol] && market[symbol].last_price); })
      .map(function (symbol) {
        return { symbol: symbol, price: market[symbol].last_price, ts: market[symbol].last_price_ts_ms };
      })
      .sort(function (a, b) { return Number(b.ts || 0) - Number(a.ts || 0); });
    return focusFirst(rows, function (row) { return row.symbol; }, focusSymbol);
  }

  function renderTicks(payload, focusSymbol) {
    var rows = tickRows(payload, focusSymbol).slice(0, MAX_MARKET_ROWS);
    els.ticksCount.textContent = String(rows.length);
    if (!rows.length) {
      els.ticksBody.innerHTML = rowEmpty(3, t("ticks.noTicks"));
      return;
    }
    els.ticksBody.innerHTML = rows.map(function (row) {
      return "<tr class=\"is-clickable" + (row.symbol === focusSymbol ? " is-focus" : "") + "\" data-symbol=\"" + escapeHtml(row.symbol) + "\">"
        + cellHtml(t("position.symbol"), shortSymbol(row.symbol))
        + cellHtml(t("ticks.price"), formatPrice(row.price), "num")
        + cellHtml(t("ticks.age"), formatAgeFromTs(row.ts, Date.now()), "num")
        + "</tr>";
    }).join("");
  }

  function trailingRows(payload, focusSymbol) {
    var trailing = (payload && payload.trailing) || {};
    var rows = [];
    Object.keys(trailing).forEach(function (symbol) {
      ["long", "short"].forEach(function (pside) {
        var sides = trailing[symbol] && trailing[symbol][pside];
        if (!sides || typeof sides !== "object") return;
        ["entry", "close"].forEach(function (kind) {
          if (sides[kind]) rows.push({ symbol: symbol, pside: pside, kind: kind, data: sides[kind] });
        });
      });
    });
    return focusFirst(rows, function (row) { return row.symbol; }, focusSymbol);
  }

  function trailingTone(status) {
    if (status === "triggered" || status === "met") return "is-ok";
    if (status === "waiting_threshold" || status === "waiting_retracement" || status === "waiting") return "is-warn";
    return "";
  }

  function renderTrailing(payload, focusSymbol) {
    var rows = trailingRows(payload, focusSymbol);
    els.trailingCount.textContent = String(rows.length);
    if (!rows.length) {
      fillList(els.trailingList, []);
      return;
    }
    fillList(els.trailingList, rows.slice(0, MAX_TRAILING_ROWS).map(function (row) {
      var data = row.data || {};
      var node = global.document.createElement("article");
      node.className = "stack-item is-clickable" + (row.symbol === focusSymbol ? " is-focus" : "");
      node.setAttribute("data-symbol", row.symbol);
      node.innerHTML = ""
        + "<p class=\"headline\">"
        + "  <span>" + escapeHtml(shortSymbol(row.symbol) + " · " + (row.pside === "long" ? t("position.long") : t("position.short")) + " " + row.kind) + "</span>"
        + "  <span class=\"pill " + trailingTone(data.status) + "\">" + escapeHtml(data.status || t("status.waiting")) + "</span>"
        + "</p>"
        + "<p class=\"subline mono\">current " + escapeHtml(formatPrice(data.current_price))
        + " · threshold " + escapeHtml(formatPrice(data.threshold_price))
        + " · retracement " + escapeHtml(formatPrice(data.retracement_price)) + "</p>"
        + "<p class=\"minor mono\">qty " + escapeHtml(formatNumber(data.qty, 6))
        + " · price " + escapeHtml(formatPrice(data.price)) + "</p>";
      return node;
    }));
  }

  function rankingLabel(entry) {
    if (!entry || !entry.symbol) return PLACEHOLDER;
    return shortSymbol(entry.symbol) + " " + formatNumber(
      entry.total_score === undefined ? entry.normalized_score : entry.total_score, 2);
  }

  function renderForager(payload) {
    var forager = (payload && payload.forager) || {};
    var nodes = [];
    ["long", "short"].forEach(function (pside) {
      var side = forager[pside];
      if (!side) return;
      var symbols = side.selected_symbols || [];
      if (!side.enabled && !symbols.length) return;
      var node = global.document.createElement("article");
      node.className = "detail-row";
      node.innerHTML = ""
        + "<p class=\"headline\"><span>" + escapeHtml(pside === "long" ? t("position.long") : t("position.short")) + "</span>"
        + "<span class=\"pill " + (side.enabled ? "is-ok" : "is-warn") + "\">"
        + escapeHtml(side.enabled ? t("bot.enabled") : t("bot.disabled")) + "</span></p>"
        + "<p class=\"subline\">" + escapeHtml(t("bot.slots") + " " + formatNumber(side.slots && side.slots.current, 0)
          + "/" + formatNumber(side.slots && side.slots.max, 0)
          + " · " + t("bot.open") + " " + formatNumber(side.slots && side.slots.open, 0)
          + " · " + t("bot.next") + " " + shortSymbol(side.next_symbol)) + "</p>"
        + "<p class=\"minor mono\">" + escapeHtml(t("bot.topRankings") + " total " + rankingLabel(side.ranking && side.ranking.top_total)
          + " · vol " + rankingLabel(side.ranking && side.ranking.top_volume)
          + " · vola " + rankingLabel(side.ranking && side.ranking.top_volatility)) + "</p>";
      nodes.push(node);
    });
    fillList(els.foragerDetails, nodes);
  }

  function renderUnstuck(payload) {
    var unstuck = (payload && payload.unstuck) || {};
    var sides = unstuck.sides || {};
    var nodes = [];
    ["long", "short"].forEach(function (pside) {
      var side = sides[pside];
      if (!side) return;
      if (side.status === "disabled" && !side.next_symbol) return;
      var tone = side.status === "ok" ? "is-ok" : side.status === "disabled" ? "" : "is-warn";
      var node = global.document.createElement("article");
      node.className = "detail-row";
      node.innerHTML = ""
        + "<p class=\"headline\"><span>" + escapeHtml(pside === "long" ? t("position.long") : t("position.short")) + "</span>"
        + "<span class=\"pill " + tone + "\">" + escapeHtml(side.status || t("common.unknown")) + "</span></p>"
        + "<p class=\"subline\">" + escapeHtml(t("bot.allowance") + " " + formatNumber(side.allowance_live, 4)
          + " · " + t("bot.nextSymbol") + " " + (side.next_symbol || PLACEHOLDER)) + "</p>"
        + "<p class=\"minor mono\">" + escapeHtml(t("bot.targetPrice") + " " + formatPrice(side.next_target_price)
          + " · " + t("bot.distance") + " " + formatRatioPercent(side.next_target_distance_ratio, 2)) + "</p>";
      nodes.push(node);
    });
    if (unstuck.has_open_order) {
      var badge = global.document.createElement("article");
      badge.className = "detail-row";
      badge.innerHTML = "<p class=\"headline\"><span class=\"pill is-warn\">" + escapeHtml(t("bot.orderOpen")) + "</span></p>";
      nodes.push(badge);
    }
    fillList(els.unstuckDetails, nodes);
  }

  // 紧凑数字：去掉多余尾零，缺失返回 "-"。事件摘要使用，避免长尾小数撑破布局。
  function fmtCompact(value, digits) {
    if (value === null || value === undefined || (typeof value === "number" && !isFinite(value))) return "-";
    var text = Number(value).toFixed(digits === undefined ? 4 : digits).replace(/\.?0+$/, "");
    return text === "-0" ? "0" : text;
  }

  function compactEntries(entries) {
    return entries.filter(function (entry) {
      var value = entry[1];
      return value !== null && value !== undefined && value !== "-" && value !== "";
    });
  }

  function summarizeObject(payload, limit) {
    if (!payload || typeof payload !== "object") return PLACEHOLDER;
    var parts = Object.keys(payload).filter(function (key) {
      return payload[key] !== null && typeof payload[key] !== "object";
    }).slice(0, limit === undefined ? 3 : limit).map(function (key) {
      var value = payload[key];
      return key + "=" + (typeof value === "number" ? fmtCompact(value, 4) : String(value));
    });
    return parts.length ? parts.join(" · ") : PLACEHOLDER;
  }

  // 按事件类型渲染一行摘要；hsl.status 需读取当前 scope schema（symbol/pside/action/raw/ema）。
  function summarizeEvent(event) {
    var payload = (event && event.payload) || {};
    function joinPairs(entries) {
      return compactEntries(entries).map(function (entry) {
        return entry[0] + " " + entry[1];
      }).join(" · ");
    }
    switch (event && event.kind) {
      case "account.balance":
        return joinPairs([
          ["eq", fmtCompact(payload.equity, 2)],
          ["bal", fmtCompact(payload.balance_raw !== undefined ? payload.balance_raw : payload.balance_snapped, 2)]
        ]);
      case "position.changed":
        return joinPairs([
          ["size", fmtCompact(payload.new_size !== undefined ? payload.new_size : payload.size, 4)],
          ["price", fmtCompact(payload.new_price !== undefined ? payload.new_price : payload.price, 4)],
          ["upnl", fmtCompact(payload.upnl, 2)]
        ]);
      case "order.executed":
      case "order.canceled":
        return joinPairs([
          ["qty", fmtCompact(payload.qty, 4)],
          ["px", fmtCompact(payload.price, 4)],
          ["type", payload.pb_order_type]
        ]);
      case "hsl.status":
        return joinPairs([
          ["observation", payload.observation_status],
          ["tier", payload.tier],
          ["scopes", payload.scope_count],
          ["sample", Array.isArray(payload.scopes) ? payload.scopes.map(function (scope) {
            return (scope.symbol || scope.signal_mode || "portfolio") + "/" + (scope.pside || "all")
              + " " + (scope.action || scope.availability || "inactive")
              + " raw " + fmtCompact(scope.raw, 4) + " ema " + fmtCompact(scope.ema, 4);
          }).join("; ") : null],
          ["omitted", payload.omitted_scopes]
        ]);
      case "hsl.transition":
        return joinPairs([
          ["tier", payload.tier],
          ["score", fmtCompact(payload.drawdown_score, 4)],
          ["halted", payload.halted]
        ]);
      case "health.summary":
        return joinPairs([
          ["loop", fmtCompact(payload.last_loop_duration_ms, 0) + "ms"],
          ["fills", fmtCompact(payload.fills, 0)],
          ["orders", fmtCompact(payload.orders_placed, 0)]
        ]);
      default:
        return summarizeObject(payload, 4);
    }
  }

  function visibleEvents(entry, focusSymbol) {
    var events = (entry && entry.recentEvents) || [];
    var ordered = focusFirst(events, function (event) { return event.symbol; }, focusSymbol);
    var balance = null;
    var rows = [];
    ordered.forEach(function (event) {
      if (event.kind === "account.balance") {
        if (!balance) balance = event;
        return;
      }
      rows.push(event);
    });
    rows = rows.slice(0, MAX_EVENT_ROWS);
    if (balance) rows.push(balance);
    return rows;
  }

  function renderEvents(entry, focusSymbol) {
    var rows = visibleEvents(entry, focusSymbol);
    els.eventsCount.textContent = String(((entry && entry.recentEvents) || []).length);
    if (!rows.length) {
      fillList(els.eventsList, []);
      return;
    }
    fillList(els.eventsList, rows.map(function (event) {
      var node = global.document.createElement("article");
      node.className = "stack-item" + (event.symbol && event.symbol === focusSymbol ? " is-focus" : "");
      node.innerHTML = ""
        + "<p class=\"headline\"><span>" + escapeHtml(event.kind || t("common.unknown")) + "</span>"
        + "<span>" + escapeHtml(formatAgeFromTs(event.ts, Date.now())) + "</span></p>"
        + "<p class=\"subline\">" + escapeHtml(event.symbol ? shortSymbol(event.symbol) : (event.pside || PLACEHOLDER)) + "</p>"
        + "<p class=\"minor mono\">" + escapeHtml(summarizeEvent(event)) + "</p>";
      return node;
    }));
  }

  /* -------------------------------- PnL -------------------------------- */

  function pnlPeriodBuckets(account, period) {
    if (PNL_TRAILING_PERIODS.indexOf(period) >= 0) {
      var bucket = account && account[period];
      return bucket ? [bucket] : [];
    }
    return Array.isArray(account && account[period]) ? account[period] : [];
  }

  function pnlPeriodSymbolRows(account, period) {
    var buckets = pnlPeriodBuckets(account, period);
    if (!buckets.length) return [];
    var bucket = buckets[buckets.length - 1];
    return Array.isArray(bucket.symbols) ? bucket.symbols : [];
  }

  function pnlAccountFor(key) {
    var data = store.pnl.data;
    if (!data || !Array.isArray(data.accounts) || !key) return null;
    var slash = key.indexOf("/");
    var exchange = slash === -1 ? key : key.slice(0, slash);
    var user = slash === -1 ? "" : key.slice(slash + 1);
    var found = null;
    data.accounts.forEach(function (account) {
      if (account.exchange === exchange && account.user === user) found = account;
    });
    return found;
  }

  function renderPnlEmpty(message) {
    els.pnlMeta.textContent = message;
    els.pnlBaseline.textContent = t("pnl.baseline") + " " + PLACEHOLDER;
    els.pnlSummaryCards.innerHTML = "";
    els.pnlSummaryCards.appendChild(emptyNode(message));
    els.pnlCurve.innerHTML = "";
    els.pnlCurve.appendChild(emptyNode(message));
    els.pnlPeriodBody.innerHTML = rowEmpty(13, message);
    els.pnlSymbolsBody.innerHTML = rowEmpty(18, message);
  }

  function renderPnlMeta(account) {
    var coverage = account.coverage || {};
    var eventCount = account.events_loaded;
    var selectedPeriod = "";
    if (TRAILING_PNL_DAYS[store.pnl.period]) {
      var bucket = account[store.pnl.period] || {};
      eventCount = Number(bucket.trades || 0)
        + Number(bucket.pending_pnl_count || 0)
        + Number(bucket.synthetic_pnl_count || 0)
        + Number(bucket.unrecognized_pnl_count || 0);
    } else {
      var periodRows = Array.isArray(account[store.pnl.period]) ? account[store.pnl.period] : [];
      var latest = periodRows.length ? periodRows[periodRows.length - 1] : null;
      eventCount = latest ? Number(latest.trades || 0)
        + Number(latest.pending_pnl_count || 0)
        + Number(latest.synthetic_pnl_count || 0)
        + Number(latest.unrecognized_pnl_count || 0) : 0;
      if (latest) selectedPeriod = latest.period || "";
    }
    var parts = [t("pnl.fills", { count: formatNumber(eventCount, 0) })];
    if (selectedPeriod) parts.push(selectedPeriod);
    var coveredStart = Number(coverage.covered_start_ms || 0);
    if (coveredStart) parts.push(t("pnl.since", { date: formatDateOnly(coveredStart, store.language) }));
    var gaps = Number(coverage.total_gaps || 0);
    if (gaps) parts.push(t("pnl.knownGaps", { count: gaps }));
    if (coverage.history_scope && coverage.history_scope !== "all") {
      parts.push(t("pnl.scope", { scope: coverage.history_scope }));
    }
    els.pnlMeta.textContent = parts.join(" · ");
  }

  function renderPnlSummaryCards(account) {
    var summary = pnlSummaryForPeriod(account, store.pnl.period);
    var rows = [
      [t("pnl.netPnl"), formatSigned(summary.net_pnl, 2), signedToneClass(summary.net_pnl)],
      [t("pnl.grossPnl"), formatSigned(summary.gross_pnl, 2), signedToneClass(summary.gross_pnl)],
      [t("pnl.fees"), formatSigned(summary.fee_paid, 2), ""],
      [t("pnl.trades"), formatNumber(summary.trades, 0), ""],
      [t("pnl.volume"), formatVolumeBreakdown(summary.volume, summary.volume_by_quote), ""],
      [t("pnl.winRate"), isMissing(summary.win_rate) ? PLACEHOLDER : formatRatioPercent(summary.win_rate, 1), ""],
      [t("pnl.winLoss"), formatNumber(summary.wins, 0) + " / " + formatNumber(summary.losses, 0), ""]
    ];
    var nonAuthoritative = Number(summary.pending_pnl_count || 0)
      + Number(summary.synthetic_pnl_count || 0)
      + Number(summary.unrecognized_pnl_count || 0);
    if (nonAuthoritative) {
      rows.push([t("pnl.nonAuthoritative"), t("pnl.nonAuthoritative", { count: nonAuthoritative }), ""]);
    }
    els.pnlSummaryCards.innerHTML = rows.map(function (row) {
      return "<article class=\"stat-card\"><p class=\"label\">" + escapeHtml(row[0]) + "</p>"
        + "<p class=\"value " + row[2] + "\">" + escapeHtml(row[1]) + "</p></article>";
    }).join("");
  }

  function renderPnlPeriodTable(account) {
    var period = store.pnl.period;
    var rows = pnlPeriodBuckets(account, period);
    var limit = PNL_ROW_LIMITS[period] || 60;
    var visible = rows.slice(-limit).reverse();
    if (!visible.length) {
      els.pnlPeriodBody.innerHTML = rowEmpty(13, t("pnl.emptyPeriods"));
      return;
    }
    els.pnlPeriodBody.innerHTML = visible.map(function (row) {
      return "<tr>"
        + cellHtml(t("pnl.period"), row.period || PLACEHOLDER, "mono")
        + cellHtml(t("pnl.grossPnl"), formatSigned(row.gross, 2), "num " + signedToneClass(row.gross))
        + cellHtml(t("pnl.fees"), formatSigned(row.fee, 2), "num")
        + cellHtml(t("pnl.netPnl"), formatSigned(row.net, 2), "num " + signedToneClass(row.net))
        + cellHtml(t("pnl.longProfit"), formatSigned(row.long_profit, 2), "num " + signedToneClass(row.long_profit))
        + cellHtml(t("pnl.longLoss"), formatSigned(row.long_loss, 2), "num " + signedToneClass(row.long_loss))
        + cellHtml(t("pnl.shortProfit"), formatSigned(row.short_profit, 2), "num " + signedToneClass(row.short_profit))
        + cellHtml(t("pnl.shortLoss"), formatSigned(row.short_loss, 2), "num " + signedToneClass(row.short_loss))
        + cellHtml(t("pnl.netShare"), isMissing(row.net_ratio) ? PLACEHOLDER : formatRatioPercent(row.net_ratio, 2), "num " + signedToneClass(row.net_ratio))
        + cellHtml(t("pnl.cumulative"), formatSigned(row.cum_net, 2), "num " + signedToneClass(row.cum_net))
        + cellHtml(t("pnl.returnRate"), isMissing(row.return_rate) ? PLACEHOLDER : formatRatioPercent(row.return_rate, 2), "num " + signedToneClass(row.return_rate))
        + cellHtml(t("pnl.trades"), formatNumber(row.trades, 0), "num")
        + cellHtml(t("pnl.volume"), formatVolumeBreakdown(row.volume, row.volume_by_quote), "num")
        + "</tr>";
    }).join("");
  }

  function renderPnlSymbols(account) {
    var rows = pnlPeriodSymbolRows(account, store.pnl.period).slice(0, PNL_SYMBOL_LIMIT);
    if (!rows.length) {
      els.pnlSymbolsBody.innerHTML = rowEmpty(18, t("pnl.emptySymbols"));
      return;
    }
    els.pnlSymbolsBody.innerHTML = rows.map(function (row) {
      return "<tr>"
        + cellHtml(t("position.symbol"), shortSymbol(row.symbol))
        + cellHtml(t("pnl.netPnl"), formatSigned(row.net, 2), "num " + signedToneClass(row.net))
        + cellHtml(t("pnl.netShare"), isMissing(row.net_ratio) ? PLACEHOLDER : formatRatioPercent(row.net_ratio, 2), "num " + signedToneClass(row.net_ratio))
        + cellHtml(t("pnl.longContribution"), formatSigned(row.long_net, 2), "num " + signedToneClass(row.long_net))
        + cellHtml(t("pnl.longShare"), isMissing(row.long_net_ratio) ? PLACEHOLDER : formatRatioPercent(row.long_net_ratio, 2), "num " + signedToneClass(row.long_net_ratio))
        + cellHtml(t("pnl.longFees"), formatSigned(row.long_fee, 2), "num")
        + cellHtml(t("pnl.longFeeShare"), isMissing(row.long_fee_ratio) ? PLACEHOLDER : formatRatioPercent(row.long_fee_ratio, 2), "num")
        + cellHtml(t("pnl.shortContribution"), formatSigned(row.short_net, 2), "num " + signedToneClass(row.short_net))
        + cellHtml(t("pnl.shortShare"), isMissing(row.short_net_ratio) ? PLACEHOLDER : formatRatioPercent(row.short_net_ratio, 2), "num " + signedToneClass(row.short_net_ratio))
        + cellHtml(t("pnl.shortFees"), formatSigned(row.short_fee, 2), "num")
        + cellHtml(t("pnl.shortFeeShare"), isMissing(row.short_fee_ratio) ? PLACEHOLDER : formatRatioPercent(row.short_fee_ratio, 2), "num")
        + cellHtml(t("pnl.grossPnl"), formatSigned(row.gross, 2), "num " + signedToneClass(row.gross))
        + cellHtml(t("pnl.fees"), formatSigned(row.fee, 2), "num")
        + cellHtml(t("pnl.feeShare"), isMissing(row.fee_ratio) ? PLACEHOLDER : formatRatioPercent(row.fee_ratio, 2), "num")
        + cellHtml(t("pnl.trades"), formatNumber(row.trades, 0), "num")
        + cellHtml(t("pnl.volume"), formatVolumeBreakdown(row.volume, row.volume_by_quote), "num")
        + cellHtml(t("pnl.winLoss"), formatNumber(row.wins, 0) + " / " + formatNumber(row.losses, 0), "num")
        + cellHtml(t("pnl.winRate"), isMissing(row.win_rate) ? PLACEHOLDER : formatRatioPercent(row.win_rate, 1), "num")
        + "</tr>";
    }).join("");
  }

  function buildPnlCurveSvg(points) {
    var width = 560;
    var height = 170;
    var pad = 14;
    var rows = (points || []).filter(function (point) {
      return point && !isMissing(point.value);
    });
    var svgAttrs = "viewBox=\"0 0 " + width + " " + height + "\" role=\"img\" aria-label=\"" + escapeHtml(t("pnl.cumulative")) + "\"";
    if (rows.length === 0) {
      return "<svg " + svgAttrs + "><text x=\"" + pad + "\" y=\"" + Math.round(height / 2)
        + "\" class=\"curve-label\">" + escapeHtml(t("common.noData")) + "</text></svg>";
    }
    var values = rows.map(function (point) { return Number(point.value); });
    if (rows.length === 1) {
      return "<svg " + svgAttrs + "><text x=\"" + Math.round(width / 2) + "\" y=\"" + Math.round(height / 2)
        + "\" text-anchor=\"middle\" class=\"curve-label\">" + escapeHtml(formatNumber(values[0], 2))
        + "</text><text x=\"" + Math.round(width / 2) + "\" y=\"" + (height - 3)
        + "\" text-anchor=\"middle\" class=\"curve-label\">" + escapeHtml(rows[0].label || "") + "</text></svg>";
    }
    var min = Math.min.apply(null, values.concat([0]));
    var max = Math.max.apply(null, values.concat([0]));
    var span = max - min || 1;
    var xAt = function (index) { return pad + ((width - 2 * pad) * index) / (rows.length - 1); };
    var yAt = function (value) { return height - pad - ((value - min) / span) * (height - 2 * pad); };
    var line = values.map(function (value, index) {
      return xAt(index).toFixed(1) + "," + yAt(value).toFixed(1);
    }).join(" ");
    var stroke = values[values.length - 1] >= 0 ? "var(--ok)" : "var(--bad)";
    var parts = ["<svg " + svgAttrs + ">"];
    if (min < 0 && max > 0) {
      parts.push("<line x1=\"" + pad + "\" y1=\"" + yAt(0).toFixed(1) + "\" x2=\"" + (width - pad)
        + "\" y2=\"" + yAt(0).toFixed(1) + "\" class=\"curve-zero\"></line>");
    }
    parts.push("<polyline points=\"" + line + "\" fill=\"none\" stroke=\"" + stroke + "\" stroke-width=\"2\"></polyline>");
    parts.push("<text x=\"" + pad + "\" y=\"" + (height - 3) + "\" class=\"curve-label\">"
      + escapeHtml(rows[0].label || "") + "</text>");
    parts.push("<text x=\"" + (width - pad) + "\" y=\"" + (height - 3)
      + "\" text-anchor=\"end\" class=\"curve-label\">" + escapeHtml(rows[rows.length - 1].label || "") + "</text>");
    parts.push("<text x=\"" + pad + "\" y=\"12\" class=\"curve-label\">"
      + escapeHtml(formatNumber(values[0], 2)) + "</text>");
    parts.push("<text x=\"" + (width - pad) + "\" y=\"12\" text-anchor=\"end\" class=\"curve-label\">"
      + escapeHtml(formatNumber(values[values.length - 1], 2)) + "</text>");
    parts.push("</svg>");
    return parts.join("");
  }

  function renderPnlPeriods() {
    if (store.pnlPeriodsLanguage !== store.language || els.pnlPeriods.children.length !== PNL_PERIODS.length) {
      els.pnlPeriods.innerHTML = PNL_PERIODS.map(function (period) {
        return "<button type=\"button\" data-period=\"" + period.id + "\">" + escapeHtml(t(period.label)) + "</button>";
      }).join("");
      store.pnlPeriodsLanguage = store.language;
    }
    Array.prototype.forEach.call(els.pnlPeriods.children, function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-period") === store.pnl.period);
    });
  }

  async function fetchPnlStats(key) {
    var slash = key.indexOf("/");
    if (slash === -1) return;
    var exchange = key.slice(0, slash);
    var user = key.slice(slash + 1);
    store.pnl.inFlight = true;
    try {
      var response = await global.fetch(
        "/pnl_stats?exchange=" + encodeURIComponent(exchange) + "&user=" + encodeURIComponent(user),
        { cache: "no-store" }
      );
      if (!response.ok) throw new Error("pnl stats HTTP " + response.status);
      var payload = await response.json();
      if (store.pnl.key !== key) return;
      store.pnl.data = payload;
      store.pnl.error = null;
      store.pnl.fetchedAt = Date.now();
    } catch (error) {
      if (store.pnl.key !== key) return;
      store.pnl.error = String((error && error.message) || error);
      store.pnl.fetchedAt = Date.now();
    } finally {
      store.pnl.inFlight = false;
    }
    requestRender();
  }

  /* ------------------------- 历史成交（fills） ------------------------- */

  var FILLS_FETCH_TTL_MS = 30000;
  var FILLS_LIMIT = 200;
  // Fills whose |net| exceeds this many quote units get a tinted row.
  var FILLS_HIGHLIGHT_NET = 2;

  function formatFillTime(tsMs) {
    var date = new Date(Number(tsMs));
    if (!isFinite(date.getTime())) return PLACEHOLDER;
    function pad(value) { return value < 10 ? "0" + value : String(value); }
    return pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + " " +
      pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
  }

  async function fetchFills(key) {
    var slash = key.indexOf("/");
    if (slash === -1) return;
    var exchange = key.slice(0, slash);
    var user = key.slice(slash + 1);
    store.fills.inFlight = true;
    try {
      var response = await global.fetch(
        "/fills?exchange=" + encodeURIComponent(exchange) +
          "&user=" + encodeURIComponent(user) + "&limit=" + FILLS_LIMIT,
        { cache: "no-store" }
      );
      if (!response.ok) throw new Error("fills HTTP " + response.status);
      var payload = await response.json();
      if (store.fills.key !== key) return;
      store.fills.data = payload;
      store.fills.error = null;
      store.fills.fetchedAt = Date.now();
    } catch (error) {
      if (store.fills.key !== key) return;
      store.fills.error = String((error && error.message) || error);
      store.fills.fetchedAt = Date.now();
    } finally {
      store.fills.inFlight = false;
    }
    requestRender();
  }

  function renderFills() {
    var key = route.botKey;
    if (store.fills.key !== key) {
      store.fills.key = key;
      store.fills.data = null;
      store.fills.error = null;
      store.fills.fetchedAt = null;
    }
    if (key && !store.fills.inFlight) {
      var stale = !store.fills.fetchedAt || Date.now() - store.fills.fetchedAt > FILLS_FETCH_TTL_MS;
      if (stale) fetchFills(key);
    }
    if (!key) {
      els.fillsMeta.textContent = "--";
      renderFillsRows([], 0);
      return;
    }
    if (store.fills.error) {
      els.fillsMeta.textContent = t("fills.unavailable");
      renderFillsRows([], 0);
      return;
    }
    var payload = store.fills.data;
    if (!payload) {
      els.fillsMeta.textContent = "…";
      renderFillsRows([], 0);
      return;
    }
    if (payload.available === false) {
      els.fillsMeta.textContent = t("fills.noCache");
      renderFillsRows([], 0);
      return;
    }
    var rows = Array.isArray(payload.fills) ? payload.fills : [];
    var coverage = payload.coverage || {};
    var newest = coverage.newest_event_ts ? formatFillTime(coverage.newest_event_ts) : "--";
    var oldest = coverage.oldest_event_ts ? formatFillTime(coverage.oldest_event_ts) : "--";
    els.fillsMeta.textContent = oldest + " ~ " + newest;
    renderFillsRows(rows, rows.length);
  }

  function renderFillsRows(rows, count) {
    els.fillsCount.textContent = String(count);
    var html = "";
    if (!rows.length) {
      html = rowEmpty(9, t("fills.empty"));
    } else {
      rows.forEach(function (row) {
        var authoritative = row.pnl_class === "authoritative";
        var net = Number(row.net) || 0;
        var rowClass = "";
        if (!authoritative) rowClass = "fill-row-pending";
        else if (Math.abs(net) > FILLS_HIGHLIGHT_NET) {
          rowClass = net > 0 ? "fill-row-big-win" : "fill-row-big-loss";
        }
        var typeLabel = row.order_type || "--";
        var sideLabel = row.side ? t("fills." + row.side) : "--";
        if (row.position_side === "long" || row.position_side === "short") {
          sideLabel += "/" + t("fills." + row.position_side);
        }
        html += '<tr class="' + rowClass + '">' +
          cellHtml(t("fills.time"), formatFillTime(row.ts_ms)) +
          cellHtml(t("position.symbol"), row.symbol || "--") +
          cellHtml(t("fills.side"), sideLabel) +
          cellHtml(t("fills.type"), typeLabel) +
          cellHtml(t("position.size"), formatNumber(row.qty, 6), "num") +
          cellHtml(t("position.price"), formatPrice(row.price), "num") +
          cellHtml(t("pnl.grossPnl"), authoritative ? formatSigned(row.pnl, 4) : "--", "num " + signedToneClass(row.pnl)) +
          cellHtml(t("pnl.fees"), formatNumber(row.fee_paid, 4), "num") +
          cellHtml(t("pnl.netPnl"), authoritative ? formatSigned(net, 4) : "--", "num " + signedToneClass(row.net)) +
          "</tr>";
      });
    }
    els.fillsBody.innerHTML = html;
  }

  function renderPnl() {
    renderPnlPeriods();
    var key = route.botKey;
    if (!key) {
      renderPnlEmpty(t("pnl.noFocusedBot"));
      return;
    }
    if (store.pnl.key !== key) {
      store.pnl.key = key;
      store.pnl.data = null;
      store.pnl.error = null;
      store.pnl.fetchedAt = null;
    }
    if (!store.pnl.inFlight) {
      var stale = !store.pnl.fetchedAt || Date.now() - store.pnl.fetchedAt > 30000;
      if (stale) fetchPnlStats(key);
    }
    if (store.pnl.error) {
      renderPnlEmpty(t("pnl.unavailable", { reason: store.pnl.error }));
      return;
    }
    var account = pnlAccountFor(key);
    if (!account) {
      renderPnlEmpty(store.pnl.data ? t("pnl.noStats") : t("pnl.loading"));
      return;
    }
    if (account.available === false) {
      renderPnlEmpty(t("pnl.unavailable", { reason: account.unavailable_reason || t("pnl.unknownReason") }));
      return;
    }
    renderPnlMeta(account);
    els.pnlBaseline.textContent = t("pnl.baseline") + " "
      + (isMissing(account.baseline_equity) ? PLACEHOLDER : formatNumber(account.baseline_equity, 2));
    renderPnlSummaryCards(account);
    var curveRows = pnlCurvePointsForPeriod(account, store.pnl.period);
    els.pnlCurve.innerHTML = buildPnlCurveSvg(curveRows);
    renderPnlPeriodTable(account);
    renderPnlSymbols(account);
  }

  /* ------------------------------ settings ------------------------------ */

  function renderSettings() {
    if (els.languageSelect.value !== store.language) els.languageSelect.value = store.language;
    els.settingsOrigin.textContent = global.location.origin;
    renderSelectedCoins();
    refreshContainerStatusIfDue();
    refreshNotifySettingsIfDue();
  }

  var containerState = { fetchedAt: 0, inFlight: false, rows: [], enabled: null };

  function renderContainers() {
    els.containerList.replaceChildren();
    if (containerState.enabled === false) {
      els.containerManagerStatus.textContent = "Off";
      els.containerManagerMessage.textContent = t("containers.disabled");
      return;
    }
    containerState.rows.forEach(function (row) {
      var item = global.document.createElement("div");
      item.className = "container-row";
      var label = global.document.createElement("div");
      label.className = "container-row-name";
      var name = global.document.createElement("strong");
      name.textContent = row.name;
      var status = global.document.createElement("span");
      status.className = "container-row-status";
      status.textContent = row.exists ? row.state + (row.status ? " · " + row.status : "") : t("containers.notCreated");
      label.appendChild(name);
      label.appendChild(status);
      item.appendChild(label);
      if (row.exists) {
        var action = global.document.createElement("button");
        action.type = "button";
        action.className = row.state === "running" ? "ghost-button" : "primary-button";
        action.textContent = t(row.state === "running" ? "containers.stop" : "containers.start");
        action.setAttribute("data-container-service", row.service);
        action.setAttribute("data-container-action", row.state === "running" ? "stop" : "start");
        item.appendChild(action);
      }
      els.containerList.appendChild(item);
    });
  }

  function refreshContainerStatusIfDue() {
    if (containerState.inFlight || Date.now() - containerState.fetchedAt < 15000) return;
    containerState.inFlight = true;
    els.containerManagerStatus.textContent = "…";
    els.containerManagerMessage.textContent = t("containers.loading");
    global.fetch("/containers", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("status unavailable");
      return response.json();
    }).then(function (payload) {
      containerState.enabled = !!payload.enabled;
      containerState.rows = Array.isArray(payload.containers) ? payload.containers : [];
      containerState.fetchedAt = Date.now();
      els.containerManagerStatus.textContent = containerState.enabled ? String(containerState.rows.length) : "Off";
      els.containerManagerMessage.textContent = "";
      renderContainers();
    }).catch(function () {
      containerState.fetchedAt = Date.now();
      els.containerManagerStatus.textContent = "--";
      els.containerManagerMessage.textContent = t("containers.unavailable");
    }).finally(function () { containerState.inFlight = false; });
  }

  function operateContainer(service, action, button) {
    button.disabled = true;
    els.containerManagerMessage.textContent = t("containers.working");
    global.fetch("/containers/" + encodeURIComponent(service) + "/" + encodeURIComponent(action), { method: "POST" })
      .then(function (response) {
        if (!response.ok) throw new Error("action failed");
        els.containerManagerMessage.textContent = t(action === "start" ? "containers.started" : "containers.stopped");
        containerState.fetchedAt = 0;
        refreshContainerStatusIfDue();
      }).catch(function () {
        els.containerManagerMessage.textContent = t("containers.failed");
        button.disabled = false;
      });
  }

  /* ------------------------- 邮件通知设置 ------------------------- */

  var notifyState = { fetchedAt: 0, inFlight: false, payload: null, formLoaded: false };

  function notifyStatsText(status) {
    if (!status || status.enabled !== true) return "";
    return t("notify.stats", { sent: status.sent_total || 0, failed: status.failed_total || 0, throttled: status.throttled_total || 0 });
  }

  function renderNotifySummary(settings) {
    var lines = [];
    var smtp = settings && settings.smtp ? settings.smtp : {};
    var recipients = settings && Array.isArray(settings.recipients) ? settings.recipients : [];
    lines.push((smtp.host || "?") + ":" + (smtp.port || "?") + " → " + (recipients.join(", ") || "-"));
    var rules = settings && settings.rules ? settings.rules : {};
    if (rules.price_change) lines.push("Δprice ≥ " + rules.price_change.pct + "% / " + rules.price_change.window_minutes + "m (" + (rules.price_change.direction || "both") + ")");
    if (rules.upnl_change) lines.push("Δupnl ≥ " + rules.upnl_change.quote + " (" + (rules.upnl_change.direction || "gain") + ")");
    lines.push(rules.stop_loss ? "HSL stop-loss: on" : "HSL stop-loss: off");
    els.notifySummary.replaceChildren();
    lines.forEach(function (line) {
      var item = global.document.createElement("div");
      item.className = "muted-line";
      item.textContent = line;
      els.notifySummary.appendChild(item);
    });
    els.notifySummary.hidden = false;
  }

  function fillNotifyForm(settings) {
    var smtp = settings && settings.smtp ? settings.smtp : {};
    var rules = settings && settings.rules ? settings.rules : {};
    els.notifySmtpHost.value = smtp.host || "";
    els.notifySmtpPort.value = String(smtp.port || 465);
    els.notifySmtpUser.value = smtp.username || "";
    els.notifySmtpPassword.value = "";
    els.notifySender.value = smtp.sender || "";
    els.notifySecurity.value = smtp.security || (String(smtp.port || "") === "465" ? "ssl" : "starttls");
    els.notifyRecipients.value = (settings && Array.isArray(settings.recipients) ? settings.recipients : []).join(", ");
    els.notifyMaxHour.value = String(settings && settings.max_emails_per_hour ? settings.max_emails_per_hour : 30);
    els.notifyPriceEnabled.checked = !!rules.price_change;
    var price = rules.price_change || {};
    els.notifyPricePct.value = price.pct !== undefined ? String(price.pct) : "5";
    els.notifyPriceWindow.value = price.window_minutes !== undefined ? String(price.window_minutes) : "30";
    els.notifyPriceCooldown.value = price.cooldown_minutes !== undefined ? String(price.cooldown_minutes) : "60";
    els.notifyPriceDirection.value = price.direction || "both";
    els.notifyUpnlEnabled.checked = !!rules.upnl_change;
    var upnl = rules.upnl_change || {};
    els.notifyUpnlQuote.value = upnl.quote !== undefined ? String(upnl.quote) : "50";
    els.notifyUpnlCooldown.value = upnl.cooldown_minutes !== undefined ? String(upnl.cooldown_minutes) : "120";
    els.notifyUpnlDirection.value = upnl.direction || "gain";
    els.notifyStopEnabled.checked = !!rules.stop_loss;
    var stop = rules.stop_loss || {};
    els.notifyStopCooldown.value = stop.cooldown_minutes !== undefined ? String(stop.cooldown_minutes) : "30";
    notifyState.formLoaded = true;
  }

  function renderNotify() {
    var payload = notifyState.payload;
    if (!payload) {
      els.notifyStatus.textContent = "--";
      els.notifyMessage.textContent = "";
      els.notifyForm.hidden = true;
      els.notifySave.hidden = true;
      els.notifyTest.hidden = true;
      els.notifySummary.hidden = true;
      return;
    }
    var stats = notifyStatsText(payload.status);
    els.notifyStatus.textContent = payload.mode === "off" ? "Off" : payload.mode === "web" ? (payload.configured ? "Web" : "Web · …") : "File";
    if (payload.mode === "off") {
      els.notifyMessage.textContent = t("notify.disabled");
      els.notifyForm.hidden = true;
      els.notifySave.hidden = true;
      els.notifyTest.hidden = true;
      els.notifySummary.hidden = true;
      return;
    }
    if (payload.error) {
      els.notifyMessage.textContent = payload.error + (stats ? " · " + stats : "");
    } else if (payload.mode === "file") {
      els.notifyMessage.textContent = t("notify.fileMode") + (stats ? " · " + stats : "");
    } else if (!payload.configured) {
      els.notifyMessage.textContent = t("notify.unconfigured");
    } else if (stats) {
      els.notifyMessage.textContent = stats;
    } else {
      els.notifyMessage.textContent = "";
    }
    var editable = payload.mode === "web";
    els.notifyForm.hidden = !editable;
    els.notifySave.hidden = !editable;
    els.notifyTest.hidden = !(payload.mode === "file" ? payload.configured : true);
    if (payload.configured) renderNotifySummary(payload.settings);
    else els.notifySummary.hidden = true;
    if (editable && payload.settings && !notifyState.formLoaded) fillNotifyForm(payload.settings);
  }

  function refreshNotifySettingsIfDue(force) {
    if (notifyState.inFlight || (!force && Date.now() - notifyState.fetchedAt < 15000)) return;
    notifyState.inFlight = true;
    els.notifyStatus.textContent = "…";
    els.notifyMessage.textContent = t("notify.loading");
    global.fetch("/notify/settings", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("settings unavailable");
      return response.json();
    }).then(function (payload) {
      notifyState.payload = payload;
      notifyState.fetchedAt = Date.now();
      renderNotify();
    }).catch(function () {
      notifyState.fetchedAt = Date.now();
      notifyState.payload = null;
      els.notifyStatus.textContent = "--";
      els.notifyMessage.textContent = t("notify.unavailable");
      els.notifyForm.hidden = true;
      els.notifySave.hidden = true;
      els.notifyTest.hidden = true;
      els.notifySummary.hidden = true;
    }).finally(function () { notifyState.inFlight = false; });
  }

  function collectNotifySettings() {
    var smtp = {
      host: els.notifySmtpHost.value.trim(),
      port: parseInt(els.notifySmtpPort.value, 10) || 587,
      username: els.notifySmtpUser.value.trim(),
      security: els.notifySecurity.value
    };
    if (els.notifySmtpPassword.value) smtp.password = els.notifySmtpPassword.value;
    if (els.notifySender.value.trim()) smtp.sender = els.notifySender.value.trim();
    var rules = {};
    if (els.notifyPriceEnabled.checked) {
      rules.price_change = {
        pct: parseFloat(els.notifyPricePct.value) || 5,
        window_minutes: parseInt(els.notifyPriceWindow.value, 10) || 30,
        cooldown_minutes: parseInt(els.notifyPriceCooldown.value, 10) || 0,
        direction: els.notifyPriceDirection.value
      };
    }
    if (els.notifyUpnlEnabled.checked) {
      rules.upnl_change = {
        quote: parseFloat(els.notifyUpnlQuote.value) || 50,
        cooldown_minutes: parseInt(els.notifyUpnlCooldown.value, 10) || 0,
        direction: els.notifyUpnlDirection.value
      };
    }
    if (els.notifyStopEnabled.checked) {
      rules.stop_loss = { cooldown_minutes: parseInt(els.notifyStopCooldown.value, 10) || 0 };
    }
    return {
      smtp: smtp,
      recipients: els.notifyRecipients.value.split(/[\s,;]+/).filter(function (value) { return value !== ""; }),
      max_emails_per_hour: parseInt(els.notifyMaxHour.value, 10) || 30,
      rules: rules
    };
  }

  function saveNotifySettings() {
    els.notifySave.disabled = true;
    els.notifyMessage.textContent = t("notify.saving");
    global.fetch("/notify/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(collectNotifySettings())
    }).then(function (response) {
      return response.text().then(function (text) {
        if (!response.ok) throw new Error(text || ("HTTP " + response.status));
        return JSON.parse(text);
      });
    }).then(function (payload) {
      notifyState.payload = Object.assign({}, notifyState.payload, {
        configured: true,
        settings: payload.settings,
        status: payload.status,
        error: null
      });
      notifyState.formLoaded = false;
      renderNotify();
      fillNotifyForm(payload.settings);
    }).catch(function (error) {
      els.notifyMessage.textContent = t("notify.saveFailed", { error: error.message });
    }).finally(function () { els.notifySave.disabled = false; });
  }

  function sendNotifyTest() {
    els.notifyTest.disabled = true;
    els.notifyMessage.textContent = t("notify.testing");
    global.fetch("/notify/test", { method: "POST" }).then(function (response) {
      return response.text().then(function (text) {
        if (!response.ok) throw new Error(text || ("HTTP " + response.status));
        return JSON.parse(text);
      });
    }).then(function (payload) {
      if (payload.ok) els.notifyMessage.textContent = t("notify.testOk");
      else els.notifyMessage.textContent = t("notify.testFail", { error: "SMTP" });
      notifyState.payload = Object.assign({}, notifyState.payload, { status: payload.status });
      renderNotify();
    }).catch(function (error) {
      els.notifyMessage.textContent = t("notify.testFail", { error: error.message });
    }).finally(function () { els.notifyTest.disabled = false; });
  }

  function readSelectedCoins() {
    try {
      var values = JSON.parse(global.localStorage.getItem(COIN_SELECTION_STORAGE_KEY) || "[]");
      return Array.isArray(values) ? Array.from(new Set(values.filter(function (value) { return /^[A-Z0-9.-]{1,20}$/.test(value); }))) : [];
    } catch (error) { return []; }
  }

  function renderSelectedCoins() {
    var selected = readSelectedCoins();
    els.coinPickerCount.textContent = String(selected.length);
    els.coinPickerSelected.replaceChildren();
    selected.forEach(function (symbol) {
      var button = global.document.createElement("button");
      button.type = "button";
      button.className = "coin-picker-item";
      button.setAttribute("data-coin-remove", symbol);
      button.setAttribute("aria-label", t("coins.selected") + ": " + symbol + " (remove)");
      button.textContent = symbol + " ×";
      els.coinPickerSelected.appendChild(button);
    });
  }

  function renderCoinCandidates(coins) {
    els.coinPickerResults.replaceChildren();
    coins.forEach(function (coin) {
      var button = global.document.createElement("button");
      button.type = "button";
      button.className = "coin-picker-item";
      button.setAttribute("data-coin-symbol", coin.symbol);
      button.setAttribute("aria-pressed", String(readSelectedCoins().indexOf(coin.symbol) >= 0));
      var label = global.document.createElement("span");
      label.textContent = coin.name + " (" + coin.symbol + ")";
      var rank = global.document.createElement("span");
      rank.className = "coin-picker-rank";
      rank.textContent = coin.rank ? "#" + coin.rank : "";
      button.appendChild(label);
      button.appendChild(rank);
      els.coinPickerResults.appendChild(button);
    });
  }

  function loadCoinCandidates() {
    els.coinLoad.disabled = true;
    els.coinPickerStatus.textContent = t("coins.loading");
    var query = els.coinSearch.value.trim();
    var url = "/coin-candidates" + (query ? "?q=" + encodeURIComponent(query) : "");
    global.fetch(url, { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("listing unavailable");
      return response.json();
    }).then(function (payload) {
      var coins = Array.isArray(payload.coins) ? payload.coins : [];
      renderCoinCandidates(coins);
      els.coinPickerStatus.textContent = t("coins.loaded", { count: coins.length });
    }).catch(function () {
      els.coinPickerStatus.textContent = t("coins.unavailable");
      els.coinPickerResults.replaceChildren();
    }).finally(function () { els.coinLoad.disabled = false; });
  }

  function updateCoinSelection(symbol, add) {
    var selected = readSelectedCoins().filter(function (value) { return value !== symbol; });
    if (add) selected.push(symbol);
    try { global.localStorage.setItem(COIN_SELECTION_STORAGE_KEY, JSON.stringify(selected)); } catch (error) {}
    renderSelectedCoins();
    Array.prototype.forEach.call(els.coinPickerResults.querySelectorAll("[data-coin-symbol]"), function (button) {
      button.setAttribute("aria-pressed", String(readSelectedCoins().indexOf(button.getAttribute("data-coin-symbol")) >= 0));
    });
  }

  /* ------------------------- 数据流与事件绑定 ------------------------- */

  function refreshSnapshot() {
    return global.fetch("/snapshot", { cache: "no-store" })
      .then(function (response) {
        if (!response.ok) throw new Error("snapshot HTTP " + response.status);
        return response.json();
      })
      .then(function (payload) {
        store.bots = mergeSnapshots(store.bots, payload, Date.now());
        store.snapshotLoading = false;
        store.snapshotError = false;
        store.lastUpdateTs = Date.now();
        requestRender();
      })
      .catch(function (error) {
        store.snapshotLoading = false;
        store.snapshotError = true;
        requestRender();
        throw error;
      });
  }

  function refreshHealth() {
    if (store.healthInFlight) return Promise.resolve();
    store.healthInFlight = true;
    return global.fetch("/health", { cache: "no-store" })
      .then(function (response) {
        if (!response.ok) throw new Error("health HTTP " + response.status);
        return response.json();
      })
      .then(function (payload) {
        store.relayAvailable = relayHealthAvailable(payload);
        requestRender();
      })
      .catch(function () {
        store.relayAvailable = false;
        requestRender();
      })
      .finally(function () {
        store.healthInFlight = false;
      });
  }

  function handleMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "snapshot" || message.type === "snapshot_bundle") {
      store.bots = mergeSnapshots(store.bots, message, Date.now());
      store.snapshotLoading = false;
      store.snapshotError = false;
      store.lastUpdateTs = Date.now();
    } else if (message.type === "event" || message.type === "history") {
      var next = mergeEvent(store.bots, message);
      if (next !== store.bots) {
        store.bots = next;
        store.lastUpdateTs = Date.now();
      } else {
        return;
      }
    } else if (message.type === "resync_required") {
      // relay 队列溢出会丢消息，必须重拉快照。
      refreshSnapshot().catch(function () {});
      return;
    } else {
      return;
    }
    requestRender();
  }

  function setConnectionState(state) {
    store.connectionState = state;
    requestRender();
  }

  function scheduleReconnect() {
    if (store.reconnectTimer) return;
    var delay = Math.min(
      RECONNECT_BASE_DELAY_MS * Math.pow(2, store.reconnectAttempt),
      RECONNECT_MAX_DELAY_MS
    ) + Math.random() * RECONNECT_JITTER_MS;
    store.reconnectAttempt += 1;
    setConnectionState("reconnecting");
    store.reconnectTimer = global.setTimeout(function () {
      store.reconnectTimer = null;
      connectWs();
    }, delay);
  }

  function connectWs() {
    if (store.ws) {
      try {
        store.ws.onclose = null;
        store.ws.close();
      } catch (error) {
        // 忽略关闭异常，直接重建连接
      }
      store.ws = null;
    }
    var url = new global.URL("/ws", global.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    var socket;
    try {
      socket = new global.WebSocket(url);
    } catch (error) {
      setConnectionState("disconnected");
      scheduleReconnect();
      return;
    }
    store.ws = socket;
    setConnectionState(store.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    socket.onopen = function () {
      store.reconnectAttempt = 0;
      setConnectionState("connected");
      // 重连成功后重新同步快照，补齐断线期间的状态变化。
      refreshSnapshot().catch(function () {});
    };
    socket.onmessage = function (event) {
      var message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        return;
      }
      handleMessage(message);
    };
    socket.onclose = function () {
      setConnectionState("disconnected");
      scheduleReconnect();
    };
    socket.onerror = function () {
      // 关闭事件会紧接着触发，重连逻辑统一在那里处理。
    };
  }

  function manualReconnect() {
    if (store.reconnectTimer) {
      global.clearTimeout(store.reconnectTimer);
      store.reconnectTimer = null;
    }
    store.reconnectAttempt = 0;
    refreshSnapshot().catch(function () {});
    connectWs();
  }

  function setLanguage(language) {
    var next = isSupportedLanguage(language) ? language : FALLBACK_LANGUAGE;
    if (next === store.language) return;
    store.language = next;
    try {
      global.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch (error) {
      // 隐私模式下 localStorage 可能不可用，忽略即可。
    }
    requestRender();
  }

  function readStoredLanguage() {
    try {
      return global.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    } catch (error) {
      return null;
    }
  }

  function bindEvents() {
    els.languageToggle.addEventListener("click", function () {
      setLanguage(store.language === "zh-CN" ? "en" : "zh-CN");
    });
    els.languageSelect.addEventListener("change", function () {
      setLanguage(els.languageSelect.value);
    });
    els.connectionRetry.addEventListener("click", manualReconnect);
    els.loginForm.addEventListener("submit", function (event) {
      event.preventDefault();
      els.loginError.hidden = true;
      els.loginSubmit.disabled = true;
      global.fetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(loginPayload(els.loginUsername.value, els.loginPassword.value, els.loginRemember.checked))
      }).then(function (response) {
        if (!response.ok) throw new Error(response.status === 503 ? t("auth.unconfigured") : response.status === 429 ? t("auth.throttled") : t("auth.invalid"));
        els.loginGate.hidden = true;
        els.logoutButton.hidden = false;
        startMonitorData();
      }).catch(function (error) {
        els.loginError.textContent = error.message;
        els.loginError.hidden = false;
      }).finally(function () {
        // 无论成败都清空密码框：失败后保留明文密码属于安全隐患
        els.loginPassword.value = "";
        els.loginSubmit.disabled = false;
      });
    });
    els.logoutButton.addEventListener("click", function () {
      global.fetch("/auth/logout", { method: "POST" }).finally(function () { global.location.reload(); });
    });
    els.coinLoad.addEventListener("click", loadCoinCandidates);
    els.coinSearch.addEventListener("keydown", function (event) { if (event.key === "Enter") { event.preventDefault(); loadCoinCandidates(); } });
    els.coinPickerResults.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("[data-coin-symbol]") : null;
      if (!button) return;
      updateCoinSelection(button.getAttribute("data-coin-symbol"), button.getAttribute("aria-pressed") !== "true");
    });
    els.coinPickerSelected.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("[data-coin-remove]") : null;
      if (button) updateCoinSelection(button.getAttribute("data-coin-remove"), false);
    });
    els.containerList.addEventListener("click", function (event) {
      var button = event.target.closest ? event.target.closest("[data-container-service]") : null;
      if (button) operateContainer(button.getAttribute("data-container-service"), button.getAttribute("data-container-action"), button);
    });
    els.notifySave.addEventListener("click", saveNotifySettings);
    els.notifyTest.addEventListener("click", sendNotifyTest);
    els.coinCopy.addEventListener("click", function () {
      var selected = readSelectedCoins().join(",");
      if (!selected) return;
      if (!global.navigator.clipboard || !global.navigator.clipboard.writeText) {
        els.coinPickerStatus.textContent = t("coins.copyUnavailable");
        return;
      }
      global.navigator.clipboard.writeText(selected).then(function () {
        els.coinPickerStatus.textContent = t("coins.copied");
      }).catch(function () { els.coinPickerStatus.textContent = t("coins.copyUnavailable"); });
    });

    els.botSearch.addEventListener("input", function () {
      setRoute({ searchTerm: els.botSearch.value }, "replace");
    });
    els.statusFilters.addEventListener("click", function (event) {
      var target = event.target.closest ? event.target.closest("[data-status]") : null;
      if (!target) return;
      setRoute({ statusFilter: target.getAttribute("data-status") }, "replace");
    });

    els.detailSwitch.addEventListener("change", function () {
      setRoute({ view: "detail", botKey: els.detailSwitch.value, symbol: "" }, "push");
    });
    els.focusSelect.addEventListener("change", function () {
      setRoute({ symbol: els.focusSelect.value || "" }, "replace");
    });
    els.focusClear.addEventListener("click", function () {
      setRoute({ symbol: "" }, "replace");
    });
    els.pnlPeriods.addEventListener("click", function (event) {
      var target = event.target.closest ? event.target.closest("[data-period]") : null;
      if (!target) return;
      store.pnl.period = target.getAttribute("data-period");
      requestRender();
    });

    // 统一的事件委托：导航、机器人卡片、币种聚焦都走这里。
    global.document.addEventListener("click", function (event) {
      var node = event.target;
      if (!node || !node.closest) return;
      var actionNode = node.closest("[data-action]");
      if (actionNode) {
        var action = actionNode.getAttribute("data-action");
        event.preventDefault();
        if (action === "nav-overview") {
          setRoute({ view: "overview", botKey: "", symbol: "" }, "push");
        } else if (action === "nav-settings") {
          setRoute({ view: "settings", botKey: "" }, "push");
        } else if (action === "retry-snapshot") {
          manualReconnect();
        }
        return;
      }
      var botNode = node.closest("[data-bot-key]");
      if (botNode) {
        setRoute({ view: "detail", botKey: botNode.getAttribute("data-bot-key"), symbol: "" }, "push");
        return;
      }
      var symbolNode = node.closest("[data-symbol]");
      if (symbolNode) {
        setRoute({ symbol: symbolNode.getAttribute("data-symbol") || "" }, "replace");
      }
    });

    global.addEventListener("popstate", function () {
      route = routeFromSearch(global.location.search);
      requestRender();
    });
  }

  var monitorDataStarted = false;
  function startMonitorData() {
    if (monitorDataStarted) return;
    monitorDataStarted = true;
    refreshSnapshot().catch(function () {});
    refreshHealth();
    connectWs();
    store.snapshotTimer = global.setInterval(function () {
      refreshSnapshot().catch(function () {});
    }, SNAPSHOT_POLL_MS);
    store.healthTimer = global.setInterval(refreshHealth, HEALTH_POLL_MS);
    store.clockTimer = global.setInterval(renderConnection, 5000);
  }

  /* ------------------------- 品牌自定义（branding） ------------------------- */

  var DEFAULT_BRAND_NAME = "Passivbot Monitor";

  function fetchBranding() {
    global.fetch("/branding", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("branding unavailable");
      return response.json();
    }).then(function (payload) {
      if (!payload || typeof payload !== "object") return;
      store.branding = {
        name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : DEFAULT_BRAND_NAME,
        mark: typeof payload.mark === "string" ? payload.mark.trim() : "",
        logoUrl: typeof payload.logo_url === "string" ? payload.logo_url : ""
      };
      applyBranding();
    }).catch(function () { /* default branding stays */ });
  }

  function applyBranding() {
    var branding = store.branding;
    if (!branding) return;
    global.document.title = branding.name;
    if (branding.logoUrl) {
      els.brandMark.replaceChildren();
      var logo = global.document.createElement("img");
      logo.src = branding.logoUrl;
      logo.alt = "";
      els.brandMark.appendChild(logo);
      var icon = global.document.querySelector("link[rel~='icon']");
      if (!icon) {
        icon = global.document.createElement("link");
        icon.rel = "icon";
        global.document.head.appendChild(icon);
      }
      icon.href = branding.logoUrl;
    } else {
      els.brandMark.textContent = branding.mark || "PB";
    }
    var customized = branding.name !== DEFAULT_BRAND_NAME || (branding.mark && branding.mark !== "PB") || branding.logoUrl;
    els.brandStrong.textContent = branding.name;
    els.brandSmall.hidden = !!customized;
    els.loginTitle.textContent = t("auth.title", { name: branding.name });
  }

  function start() {
    cacheElements();
    store.language = resolveLanguage(readStoredLanguage(), global.navigator && global.navigator.language);
    bindEvents();
    fetchBranding();
    render();
    global.fetch("/auth/status", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("auth status unavailable");
      return response.json();
    }).then(function (auth) {
      if (auth.required && !auth.authenticated) {
        els.loginGate.hidden = false;
        els.logoutButton.hidden = true;
        els.loginUsername.focus();
        return;
      }
      els.logoutButton.hidden = !auth.required;
      startMonitorData();
    }).catch(function () {
      els.loginGate.hidden = false;
      els.loginError.textContent = t("auth.unavailable");
      els.loginError.hidden = false;
    });
  }

  start();
})(typeof globalThis !== "undefined" ? globalThis : this);
