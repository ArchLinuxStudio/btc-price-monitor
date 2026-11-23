# Crypto Top

一个轻量、始终置顶的跨市场实时行情监视器。默认显示 BTC / ETH 真实美元现货，并支持添加加密货币 USD / USDT 现货，以及清楚标注的加密货币和 TradFi USDT 永续合约；可运行于 Windows、macOS 和 Linux。

## 功能

- **动态自选目录**：默认保留且不可删除 BTC / ETH，可搜索并添加 Coinbase 在线 `*-USD` 现货、Bybit / Gate 股票相关 USDT 永续，以及 OKX 加密 USDT 现货和加密 / TradFi USDT 永续；应用不设置自选数量上限。主行情中的每一行都可拖动排序，也可按 `Alt + ↑/↓` 移动，顺序与精确交易所代码保存在本机。
- **品类清楚隔离**：原有 USD 现货继续使用真实美元；OKX USDT 现货独立显示为 `BTC/USDT`，永续显示为 `BTC.P` 等 `.P` 代码与 `USDT永续`。管理面板和图表保留现货、加密永续及 TradFi 类别；股票、ETF、指数、商品等永续属于衍生品，不代表直接持有标的。不会把 USDT / USDC 静默当成美元。
- **圆形标的图标**：行情、自选管理和搜索共用本地图标，包括 MU.P 等已核实的公司、基金及加密货币标识；尚无可靠匹配的产品使用圆形字母标识，实际覆盖见 [图标覆盖记录](assets/product-icons/COVERAGE.md)。
- **UTC 自然日涨跌**：涨跌幅严格使用当前交易所、当前产品的 UTC+0 当日开盘价，不使用滚动 24 小时数据，也不混入其他来源的开盘价。
- **WebSocket 实时推送**：成交发生后立即更新，不使用慢速轮询。
- **七路免费分品类行情**：Coinbase、Kraken、Bitstamp、Bitfinex 服务 USD 现货，Bybit、Gate 服务股票相关 USDT 永续，OKX 提供独立的加密 USDT 现货及加密 / TradFi USDT 永续；全部使用无需用户 API Key 的公共行情，并只订阅官方目录验证过的精确代码。
- **交互式 K 线查看**：单击任一行情行或按 `Enter` / `Space` 会打开独立的工作区最大化蜡烛图，主监视器继续显示；可切换 `1m`、`5m`、`15m`、`1h`、`1d`。默认显示最近 120 根（不足时显示已有数据）；滚轮或 `＋/−` 可放大细节或缩小间距查看更多历史，按住图表左右拖动可平移。十字线随指针显示价格和对应 K 线的 UTC 时间标记。图表按当前视图宽度提前缓冲左侧历史，通常打开后缓存约 720 根；预加载逐页进行，遇到空页、错误或限流会暂停。缩小或向过去平移超出已加载范围时，会按需加载更早数据，当前图表最多缓存 4,800 根。图表严格读取点击时正在显示的交易所，支持 Coinbase / Bybit / Gate / OKX 历史数据；若当前热备来自 Kraken / Bitstamp / Bitfinex，会明确提示暂不支持，不会静默换源。
- **图表边界浏览**：可向两端拖出留白，直到最新一根移到左侧或最旧一根移到右侧；始终保留一根完整 K 线，水平间距不变。只有确认到达该数据源最早可查询的 K 线时，日期轴才显示“历史起点”旗标并停止继续加载；普通分页边界和缓存上限不会被标为起点。日期、价格两轴采用更醒目的半粗体数值，空白处不显示虚构日期。
- **当前价格标线**：同源实时报价同步更新当前 K 线及右侧价格标签，水平虚线始终对齐最新 K 线的收盘价，按该根 K 线涨跌呈现红绿颜色。跨周期时从交易所补入实际新 K 线；数据尚未返回则显示“同步 K 线…”，报价滞后时改为灰色并明确提示。查看旧历史时保留历史价格比例，最新价格超出可视范围则在轴边显示方向箭头。
- **超紧凑界面**：宽度始终为 `208px`，默认两行报价加底部系统状态区共 `208 × 136`；四行以上报价默认在内部滚动，也可拖动底部继续增高，最多延伸到当前屏幕工作区底部或完整容纳全部自选（取较小值）。超过当前屏幕可见高度的自选继续滚动，不受 8 行限制。添加/删除面板只在点击 `+` 时临时替换行情区，隐藏系统状态区并继续封顶 `170px`。
- **每秒系统状态**：底部 `44px` 使用两行两列布局，第一行是网络／CPU，第二行是内存／GPU；上传和下载同行显示，各硬件的使用率和温度也同行显示。原生后台每秒采样，上下行速率来自同一批网络接口发送／接收字节的实际增量，采用统一单位和格式；不可用或过期的数据显示 `—`。Windows 内置 CPU／内存温度采集组件，无需另开硬件监测软件；NVIDIA 显卡通过现有驱动读取利用率和温度。
- **CPU／内存温度**：Windows 安装包包含官方 PawnIO 驱动，安装时自动处理依赖；应用默认请求管理员权限，直接双击并允许 Windows 授权即可，无需右键选择管理员启动。设置中启用开机自启后，通过高权限登录任务启动。CPU 显示可读传感器的最高当前温度；内存显示可读内存条中的最高温度，是否支持取决于内存条传感器和主板。右键托盘 → 设置可查看采集状态；驱动缺失时重新运行应用安装程序修复。
- **自动恢复**：心跳监测、超时切源、带抖动的指数退避重连；若 WebSocket 被网络拦截，会启用免费的 HTTPS 最新价兜底。
- **始终置顶**：启动、窗口重新获得焦点、系统唤醒和运行期间都会重新确认置顶状态。
- **系统托盘运行**：小行情窗口不占任务栏/Dock；K 线图是可通过任务栏或应用切换器找回的普通窗口，支持最小化、最大化和关闭。macOS 在 K 线图打开或最小化期间保留 Dock 入口，关闭图表后恢复托盘运行。Windows、macOS 可左键托盘图标恢复行情窗口；所有平台都可通过托盘菜单显示、隐藏、打开设置、查看“关于”信息或彻底退出。
- **开机自动启动**：右键系统托盘图标，点击“设置”，即可开启或关闭“开机自动启动”。启用后会在当前用户登录电脑时自动启动并显示行情窗口；修改立即生效，无需另点保存。新安装不会主动开启，设置界面会重新读取系统中的自启注册状态。请在正式安装位置启用；移动 Linux AppImage 后需重新关闭再开启。
- **三平台打包**：Tauri 2 使用系统 WebView，常驻内存和安装体积明显小于 Electron。

## 在 Windows 上运行

需要 Node.js 20+、Rust stable MSVC 工具链、Microsoft C++ Build Tools 和 WebView2。Windows 10 1803 及以上通常已经自带 WebView2。

```powershell
npm.cmd install
npm.cmd run check
npm.cmd run dev
```

前端源码使用严格 TypeScript，开发命令会自动编译为浏览器原生 ES 模块；项目不使用前端框架或打包器，生成的 `dist/` 不提交到 Git。

构建当前 Windows 用户可安装的 `.exe`：

```powershell
npm.cmd run build:windows
```

输出位于 `src-tauri/target/release/bundle/nsis/`。

窗口标题栏的 `+` 用于搜索、添加或删除自选品种；例如搜索 `MU` 可在交易所当前上架时添加 `MU.P`。在行情区单击一行（键盘可按 `Enter` / `Space`）即可查看 K 线。图表上可滚轮缩放、按住拖动平移、双击或点击“重置”回到最近 120 根；聚焦图表后也可用 `+`/`-` 缩放、`←`/`→` 平移、`Home` 跳到已加载历史开头、`End` 回到最新位置、`0` 重置。需要继续查询更早历史或加载失败时，可点击“继续加载”；已有图表会保留。图表窗口关闭、按 `Esc` 或 Alt+F4 时只会隐藏，主监视器不会随图表打开或关闭而消失。右侧关闭按钮只把监视器隐藏到系统托盘，程序仍保持运行，恢复窗口后会自动继续刷新行情。右键单击托盘图标并选择“关于 Crypto Top”可查看当前版本、应用图标和简要 GPL 许可信息；点击 GitHub 图标会使用系统默认浏览器打开项目仓库。选择“退出 Crypto Top”才会完全退出。Windows 可能会根据系统设置把新托盘图标放进 `^` 隐藏图标区域。

## macOS / Linux

源代码完全共用，但安装包必须在目标系统上构建。macOS 安装包最低要求 macOS 12.0。仓库内的 `.github/workflows/build-desktop.yml` 可以生成：

- Windows x64：NSIS `.exe`
- macOS：Apple Silicon 和 Intel `.dmg`
- Linux x64：`.AppImage` 和 `.deb`

推送与 `package.json` 版本一致的 `vMAJOR.MINOR.PATCH` 标签后，工作流会在四个平台构建完成后自动创建或更新对应的 GitHub Release，并把上述安装包全部附加到 Release。手动运行工作流时只保留 Actions Artifacts，不会创建 Release；若自动发布步骤失败，应重新运行全部工作，而不是只重跑发布任务。

也可以在对应平台安装 [Tauri 官方前置依赖](https://v2.tauri.app/start/prerequisites/) 后运行 `npm run build`。

## 行情来源

- [Coinbase Advanced Trade WebSocket](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-overview)：`wss://advanced-trade-ws.coinbase.com`
- [Coinbase Exchange Products](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-all-known-trading-pairs)：提供无需密钥的在线美元币种目录；程序只在首次打开管理面板时加载并在本次运行中缓存。
- [Kraken WebSocket v2](https://docs.kraken.com/exchange/api-reference/spot-websocket-v2/ticker)：`wss://ws.kraken.com/v2`
- [Bitstamp WebSocket v2](https://www.bitstamp.net/websocket/v2/)：`wss://ws.bitstamp.net`，订阅真实 USD 现货成交。
- [Bitstamp Markets / OHLC](https://www.bitstamp.net/api/)：后台读取官方启用中的 USD 现货目录，为自选币建立精确映射；从 UTC 零点后的最早小时 K 线取得同源开盘价。
- [Bitfinex Public Trades](https://docs.bitfinex.com/reference/ws-public-trades)：`wss://api-pub.bitfinex.com/ws/2`，为 BTC / ETH 提供真实 USD 成交热备。
- [Bitfinex Public Candles](https://docs.bitfinex.com/reference/ws-public-candles)：在同一条 WebSocket 上订阅 `1D` UTC 日 K，不依赖其缺少浏览器 CORS 的 REST 接口。
- [Coinbase Exchange Candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles)：从当天 UTC 零点到当前时间查询一小时 K 线，并取当日最早成交的开盘价。
- [Kraken Ticker](https://docs.kraken.com/api-reference/market-data/get-ticker-information)：字段 `o` 是 Kraken 官方定义的 UTC 当日开盘价。
- [Bybit V5 Instruments](https://bybit-exchange.github.io/docs/v5/market/instrument)：动态读取 `stock + US + LinearPerpetual + Trading + USDT` 合约，使用官方 `underlyingTicker`、名称和精确交易代码。
- [Bybit Public Ticker WebSocket](https://bybit-exchange.github.io/docs/v5/websocket/public/ticker)：`wss://stream.bybit.com/v5/public/linear`；HTTPS ticker 与 `D` 日 K 在 WebSocket 失效和 UTC 开盘加载时按需使用。
- [Gate Futures API](https://www.gate.com/docs/developers/apiv4/en/#futures)：动态读取启用且未进入下架流程的 `stocks` 类 USDT 合约，并使用精确合约名订阅行情和查询 `1d` UTC 日 K。
- [Gate Futures WebSocket](https://www.gate.com/docs/developers/futures/ws/en/)：`wss://fx-ws.gateio.ws/v4/ws/usdt`，频道 `futures.tickers`。
- [OKX V5 公共行情](https://www.okx.com/docs-v5/en/)：从 `/api/v5/public/instruments` 动态读取启用中的加密 USDT 现货及 USDT 线性永续，保留官方类别与 `instId`；价格使用 `wss://ws.okx.com/ws/v5/public` 的 `tickers`，HTTPS ticker 按需兜底。日涨跌幅使用同产品 `1Dutc` K 线，历史及最新 K 线分别使用 `history-candles` / `candles`。

Coinbase WebSocket 会按当前 USD 现货自选列表订阅；Kraken 与 Bitfinex 为内置且已验证的 BTC / ETH 提供备用，Bitstamp 通过官方市场目录扩展能够精确匹配的 USD 现货。Bybit、Gate 与 OKX 的股票类 USDT 永续仅在类别与规范代码完全相同时合并来源，`AAPL` 与 `AAPLX` 之类的别名不会被猜成同一产品。OKX 加密现货、加密永续、商品等 TradFi 永续分别保存，均不混入原有 USD 现货。当前目录已提供加密、股票类（含 ETF / 指数）和商品永续；外汇、债券类别仅在 OKX 官方目录实际列出符合条件的产品后出现。

USD 现货优先显示 5 秒内的 Coinbase 行情；有 Bybit 精确映射的股票相关合约同样短暂优先 Bybit，其余具有 OKX 映射的产品优先 OKX。主源不够新鲜时，程序从该产品支持的实时 WebSocket 中选择最新健康成交，仅在实时源均失效时使用对应的 Coinbase / Bybit / Gate / OKX HTTPS 兜底。某个低流动品种缺少新成交只会让该品种变为延迟或启用兜底，不会拖累共享连接；需要确认订阅的来源若拒绝或超时会自动退避重连。UTC 开盘价只为当前实际显示的来源按需加载，免费 REST 工作每批最多并发 3 个请求。

涨跌幅始终和当前显示价格使用同一交易所、同一现货或永续产品的 UTC 日开盘价，避免跨交易所或借用标的股票开盘价。程序根据交易所消息时间识别 UTC 换日；跨日后昨日基准立即失效，新基准加载完成前显示 `—`。

以上来源均按其公开接口与当前使用条款接入；如果将行情用于商业化产品或再分发，应另外复核各数据提供方届时的许可要求。

## 平台边界

“始终置顶”适用于正常桌面会话。操作系统安全桌面（例如 Windows UAC）、锁屏、独占全屏应用，以及部分 Linux Wayland 合成器可以覆盖或限制普通应用窗口；应用无法绕过这些系统安全边界。Linux 托盘图标依赖桌面环境提供 StatusNotifier/AppIndicator 支持，部分精简 Wayland 环境可能需要对应扩展。未签名的测试安装包也可能触发 Windows SmartScreen 或 macOS Gatekeeper 提示，正式分发时应配置代码签名。

## 开发文档

新的开发 Thread 请从 [`AGENTS.md`](AGENTS.md) 和 [`docs/INDEX.md`](docs/INDEX.md) 开始；当前状态与下一步见 [`docs/CURRENT_STATE.md`](docs/CURRENT_STATE.md)。这些文件是持久化开发上下文，README 继续只承担用户使用说明。

## 许可证

本项目仅按 [GNU General Public License v3.0](LICENSE)（SPDX：`GPL-3.0-only`）授权，不包含“或任何后续版本”选项。
