# Crypto Top

一个轻量、始终置顶的跨市场行情监视器。默认显示 BTC / ETH 真实美元现货，支持添加加密货币 USD / USDT 现货、加密货币和 TradFi USDT 永续合约以及 Bitget 外汇差价合约（CFD）。适用于 Windows、macOS 和 Linux。

## 功能

- **动态自选目录**：首次使用时显示 BTC 和 ETH 美元现货，每项都可以删除。点击 `+` 可搜索并添加交易所已上架的产品。主行情中的每一行都可拖动排序，也可按 `Alt + ↑/↓` 移动，顺序与交易所选择保存在本机。
- **按交易所自选**：搜索 `ETHUSD`，可分别添加 Coinbase 和 Kraken 的美元现货。搜索 `OKX:ETHUSDT` 可找到 OKX 的 USDT 现货，`OKX:ETHUSDT.P` 对应永续合约。每行显示交易所、价格和该市场的 UTC 日涨跌。
- **行情标记**　右键点击行情行，或聚焦该行后按 `Shift+F10`，即可添加、换色或取消左侧旗标。共有七种颜色，初始为红色。按 `Alt+Enter`（macOS 为 `Option+Return`）可快速切换标记，再次添加时沿用最近选色。标记保存在本机，同一交易对可按交易所分别标记，移出自选后重新添加也会保留。
- **圆形标的图标**：行情、自选管理、搜索和 K 线图例共用本地图标，包括 OKB 现货与永续、Anthropic（ANTUSDT.P）和美光（MUUSDT.P）。尚未核实图标的产品显示字母标识。[图标覆盖记录](assets/product-icons/COVERAGE.md)
- **UTC 自然日涨跌**：涨跌幅严格使用当前交易所、当前产品的 UTC+0 当日开盘价，不使用滚动 24 小时数据，也不混入其他来源的开盘价。
- **行情刷新**　支持 WebSocket 的交易所通过推送更新报价。Bitget 外汇 CFD 行情约每 5 秒刷新一次。
- **免费行情**　Coinbase、Kraken、Bitstamp 和 Bitfinex 提供 USD 现货，Bybit 和 Gate 提供股票相关 USDT 永续，OKX 提供加密 USDT 现货及加密 / TradFi USDT 永续，Bitget 提供外汇 CFD。无需填入交易所 API Key。
- **交互式 K 线查看**：在任意屏幕的行情窗口单击一行或按 `Enter` / `Space`，K 线都会在系统主屏显示。首次打开或关闭后重开时，图表在主屏工作区最大化。如果已将图表拖到副屏，再次点击行情会把它移回主屏，并保留最大化或还原状态。行情窗口继续显示。图表顶部保留五个常用周期快捷键，点下拉箭头可查看当前交易所支持的全部周期。默认显示最近 120 根（不足时显示已有数据）；滚轮或 `＋/−` 可放大细节或缩小间距查看更多历史，按住图表左右拖动可平移。图表默认以 UTC+8 显示时间。点击右下角的实时时钟可切换时区；时间轴、十字线和 K 线详情会同步切换，下次打开时沿用所选时区。日 K 仍按交易所的 UTC 自然日分段，在 UTC+8 下开盘时刻为 08:00。图表按当前视图宽度提前缓冲左侧历史，每页 240 根的市场通常会缓存约 720 根；预加载逐页进行，遇到空页、错误或限流会暂停。缩小或向过去平移超出已加载范围时，会按需加载更早数据，当前图表最多缓存 4,800 根。指定交易所的行可直接打开该所的 K 线，自动选源行使用点击时的报价来源。Coinbase、Bybit、Gate、OKX 和 Bitget 提供同源历史 K 线。
- **价格轴缩放**　在右侧价格刻度上向上拖动可拉伸 K 线，向下拖动可压缩。手动缩放后，按住图中空白处上下拖动可移动价格范围。双击价格轴或点亮轴底的 **A**，即可按当前画面中的 K 线自动缩放，并保留正在查看的时间范围。
- **对数刻度**　点轴底的 **L** 或按 `Alt+L`（macOS 为 `Option+L`）可切换对数刻度，使相同涨跌比例占用相同高度。右键价格轴也能选择自动缩放、普通刻度或对数刻度。图表会在本机记住刻度类型，换标的或周期后重新自动缩放。
- **刻度与网格**　黑色画布上的细点网格对齐两轴刻度。纵向放大时，价格轴会缩小价差步长并按需增加小数位。时间轴优先标出当前时区的年、月、日期边界，空间足够时再显示盘中时刻。右上角齿轮可分别开关横线和竖线。
- **成交量**　图底的红绿柱与每根 K 线对齐。移动十字线可在左上角读取对应 K 线的交易所成交量与单位，齿轮菜单可隐藏量柱。两种网格线和成交量的显示选择都会保存在本机。Bitget 外汇 CFD 数据不含成交量，图表会隐藏成交量开关。
- **K 线画图**：点左栏线条图标可重复使用上次选择的工具，点旁边的箭头可选趋势线、水平线、垂直线、水平射线、射线、延长线或平行通道。斐波那契回撤、矩形和日期与价格范围可从左栏直接选择。水平射线点一次，从所选 K 线向右标记价位。射线按两点确定延伸方向，延长线则向两端延伸。画平行通道时，先点两次定趋势，再点第三次定宽度。用日期和价格范围点选起止位置，即可读取价差、涨跌幅与经过的时间。
- 向左拖动图表，可在最新 K 线右侧留出空间。光标移到这片区域时，左上角继续显示最新一根 K 线的开、高、低、收。绘图时可以在这里落点，也可以把已有图形或端点拖到未来时间。
- 点选已有图形后，拖动线条可整体移动，拖动端点可单独调整。对象树按图表所选时区显示垂直线的日期和时间，便于区分多条标记。按 `Delete` 删除选中图形，按 `Esc` 取消当前绘制或拖动。顶部箭头可撤销、重做当前标的和交易所刚完成的绘图编辑，包括找回误删的图形。也可按 `Ctrl+Z` 撤销、`Ctrl+Shift+Z` 重做，macOS 对应使用 `⌘`。图形按标的和交易所自动保存在本机，切换周期或时区仍按原始时间和价格定位，重开图表后可继续编辑。
- **图表边界浏览**　底栏可查看近 1 日、5 日、1 月、3 月、6 月或 1 年，图表会自动选择采样周期。两个箭头可跳到已加载行情的两端。顶部可切换蜡烛图和收盘价折线，齿轮菜单可切换开高低收数据。右侧数据窗口可查看十字线所在 K 线，对象树可选择和删除当前标的、当前交易所的画线。窄窗口把这两个入口收进顶栏右侧。将指针移入图表或用键盘聚焦图表，即可使用图底悬浮栏缩放、左右平移和复位。可向两端拖出留白，直到最新一根移到左侧或最旧一根移到右侧，始终保留一根完整 K 线。交易所数据确认已到可查询的最早 K 线时，日期轴会显示“历史起点”旗标并停止继续加载。
- **当前价格标线**：同源实时报价同步更新当前 K 线及右侧价格标签，水平虚线始终对齐最新 K 线的收盘价，按该根 K 线涨跌呈现红绿颜色。跨周期时从交易所补入实际新 K 线；数据尚未返回则显示“同步 K 线…”，报价滞后时改为灰色并明确提示。查看旧历史时保留历史价格比例，最新价格超出可视范围则在轴边显示方向箭头。
- **超紧凑界面**：宽度始终为 `208px`，空列表和单行报价的窗口高度为 `103px`，默认两行报价加底部系统状态区共 `208 × 136`。手动启动或开机自启时，窗口会按已保存的自选数量自动调整高度，连同底栏一起显示。添加标的后也会重新调整，最多延伸到当前屏幕工作区底部。放不下的行情可在列表内滚动，五项及以上也可拖动底部手动调高或调低。添加/删除面板只在点击 `+` 时临时替换行情区，隐藏系统状态区并继续封顶 `170px`。
- **每秒系统状态**：底部 `44px` 使用两行两列布局，第一行是网络／CPU，第二行是内存／GPU；上传和下载同行显示，各硬件的使用率和温度也同行显示。原生后台每秒采样，上下行速率来自同一批网络接口发送／接收字节的实际增量，采用统一单位和格式；不可用或过期的数据显示 `—`。Windows 内置 CPU／内存温度采集组件，无需另开硬件监测软件；NVIDIA 显卡通过现有驱动读取利用率和温度。
- **CPU／内存温度**：Windows 安装包包含官方 PawnIO 驱动，安装时自动处理依赖；应用默认请求管理员权限，直接双击并允许 Windows 授权即可，无需右键选择管理员启动。设置中启用开机自启后，通过高权限登录任务启动。CPU 显示可读传感器的最高当前温度；内存显示可读内存条中的最高温度，是否支持取决于内存条传感器和主板。右键托盘 → 设置可查看采集状态；驱动缺失时重新运行应用安装程序修复。
- **自动恢复**：连接中断后按退避策略重连。指定交易所的行只使用该交易所的数据，可用时通过同所 HTTPS 获取最新价。自动选源行允许切换至该交易对的其他已验证来源。
- **始终置顶**：启动、窗口重新获得焦点、系统唤醒和运行期间都会重新确认置顶状态。
- **系统托盘运行**：小行情窗口不占任务栏/Dock；K 线图是可通过任务栏或应用切换器找回的普通窗口，支持最小化、最大化和关闭。macOS 在 K 线图打开或最小化期间保留 Dock 入口，关闭图表后恢复托盘运行。Windows、macOS 可左键托盘图标恢复行情窗口；所有平台都可通过托盘菜单显示、隐藏、打开设置、查看“关于”信息或彻底退出。
- **开机自动启动**　右键托盘图标，打开“设置”即可开启或关闭。开关会读取系统中的实际状态，新安装默认关闭。开启后，下次登录会自动显示行情窗口。Windows 支持安装到 D 盘等自选目录。安装位置在系统的 Program Files 目录之外时，安装程序会把同一版本的程序和温度组件另存到受保护的 `Program Files\Crypto Top Startup`，供登录时使用。旧版用户请先从托盘退出，在原目录重新安装修复版，再开启自启。遇到相同版本的安装提示时，选择 **Add/Reinstall components**。移动 Linux AppImage 后需重新关闭再开启。
- **三平台打包**：Tauri 2 使用系统 WebView，常驻内存和安装体积明显小于 Electron。

## 行情数据来源

| 交易所 | 项目已接入的行情 | 同源历史 K 线 |
| --- | --- | --- |
| Coinbase | 在线加密货币／真实 USD 现货 | 支持 |
| Kraken | BTC、ETH 的真实 USD 现货 | 仅实时报价 |
| Bitstamp | BTC、ETH 及与 Coinbase 目录精确匹配的已启用 USD 现货 | 仅实时报价 |
| Bitfinex | BTC、ETH 的真实 USD 现货 | 仅实时报价 |
| OKX | 加密 USDT 现货、加密 USDT 永续，以及股票、ETF、指数、商品等 TradFi USDT 永续 | 支持 |
| Bybit | 目录中符合条件的美国股票相关 USDT 永续 | 支持 |
| Gate | 目录中已启用的股票相关 USDT 永续 | 支持 |
| Bitget | 外汇差价合约（CFD）买一价，按货币对的实际币种计价 | 1 分、15 分、1 小时、4 小时、日线 |

**添加外汇**　点击 `+`，搜索「外汇」查看当前可用货币对，也可以输入 `EURUSD`、`USD/JPY`、`USDCNH` 或「离岸人民币」。选择 Bitget 对应行即可添加。USD/CNH 表示美元兑离岸人民币。

Bitget 行情约每 5 秒刷新一次，显示差价合约的买一价。日涨跌幅使用同一货币对的 UTC 零点买一价日线开盘值。休市或断网后保留上次报价并标记滞后，当天没有开盘价时显示 `—`。外汇 CFD 行情不能作为银行结售汇报价。

点击 `+`，输入交易对后选择带有所需交易所名称的结果。同一交易对可多次添加，每家交易所各占一行。再次搜索可添加另一来源，点击自选项右侧的 `×` 可单独移除该行。有两项及以上时，点击搜索框旁的「清空」并确认，即可一次移除全部自选。重启后列表仍为空，点击「＋ 添加自选」即可重新添加。要恢复默认的自动选源行，搜索 `BTCUSD` 或 `ETHUSD` 并选择「自动」。

## 用 GitHub 同步画线

画线默认保存在本机。要在自己的电脑之间同步，请先将各台电脑上的 Crypto Top 都升级到支持新版同步格式的版本。

1. 在每台电脑上安装[官方 GitHub CLI](https://cli.github.com/)。用运行应用的系统账号打开终端，执行 `gh auth login --hostname github.com --web`，登录同一个 GitHub 账号。如果已经登录，可用 `gh auth status --hostname github.com` 核对账号。
2. 从托盘打开 **设置 → 画线云同步**，开启 **GitHub 画线同步**。应用会创建或核对专用私有仓库 `crypto-top-drawings`。新电脑会自动拉取已有画线。之后每次启动、重新联网或编辑画线时，应用都会自动同步。设置中可以查看上次同步成功时间，也可以点 **立即同步**。
3. 不同交易所和标的的画线分别同步。两台电脑都改了同一交易所的同一标的时，保留最后修改的整组画线。删除也算修改，旧电脑晚些联网不会让已经删除的画线重新出现。请让各台电脑自动校准系统时间。

旧版画线没有修改时间，无法判断先后时会采用云端主版本。新版首次上传改动后，旧版应用无法读取新的同步文件。如需查找历史版本，可查看仓库中 `drawings.json` 的提交记录。

关闭同步会保留本机画线和私有仓库。同步文件仅包含图形、市场标识和修改时间。GitHub 凭据由本机 GitHub CLI 管理。

Windows 支持把 GitHub CLI 安装在 D 盘等本地自选目录。请把官方签名的 `gh.exe` 所在目录加入 PATH。每次启动后的首次同步会校验自选目录下的 CLI，并在应用的 Program Files 目录中准备一份受保护的程序副本。登录信息仍由原系统账号管理。更新 CLI 后可从托盘退出并重新打开 Crypto Top。

## 在 Windows 上运行

需要 Node.js 20+、Rust stable MSVC 工具链、Microsoft C++ Build Tools 和 WebView2。Windows 10 1803 及以上通常已经自带 WebView2。

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run dev
```

前端源码使用严格 TypeScript，开发命令会自动编译为浏览器原生 ES 模块；项目不使用前端框架或打包器，生成的 `dist/` 不提交到 Git。

运行以下命令可构建 Windows `.exe` 安装包，安装时需要管理员权限。

```powershell
npm.cmd run build:windows
```

输出位于 `src-tauri/target/release/bundle/nsis/`。

在行情区单击一行（键盘可按 `Enter` / `Space`）即可查看 K 线。图表上可滚轮缩放、按住拖动平移、双击或点击“重置”回到最近 120 根；聚焦图表后也可用 `+`/`-` 缩放、`←`/`→` 平移、`Home` 跳到已加载历史开头、`End` 回到最新位置、`0` 重置。需要继续查询更早历史或加载失败时，可点击“继续加载”；已有图表会保留。K 线窗口使用系统标题栏最小化、最大化和关闭。关闭图表或按 `Esc` 会返回主监视器，下次点击行情可再次打开图表。主监视器自己的关闭按钮会将它隐藏到系统托盘，恢复后继续刷新行情。右键单击托盘图标并选择“关于 Crypto Top”可查看当前版本、应用图标和简要 GPL 许可信息；点击 GitHub 图标会使用系统默认浏览器打开项目仓库。选择“退出 Crypto Top”才会完全退出。Windows 可能会根据系统设置把新托盘图标放进 `^` 隐藏图标区域。

## macOS / Linux

源代码完全共用，但安装包必须在目标系统上构建。macOS 安装包最低要求 macOS 12.0。仓库内的 `.github/workflows/build-desktop.yml` 可以生成：

- Windows x64：NSIS `.exe`
- macOS：Apple Silicon 和 Intel `.dmg`
- Linux x64：`.AppImage` 和 `.deb`

推送与 `package.json` 版本一致的 `vMAJOR.MINOR.PATCH` 标签后，工作流会在四个平台构建完成后自动创建或更新对应的 GitHub Release，并把上述安装包全部附加到 Release。手动运行工作流时只保留 Actions Artifacts，不会创建 Release；若自动发布步骤失败，应重新运行全部工作，而不是只重跑发布任务。

也可以在对应平台安装 [Tauri 官方前置依赖](https://v2.tauri.app/start/prerequisites/) 后运行 `npm run build`。

## 交易所接口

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
- [Bitget CFD 行情接口](https://www.bitget.com/docs/catalog/cfd-market/cfd-market)提供报价和历史 K 线。接入时实测可免登录、免密钥读取。可用性取决于当地网络、交易时段和交易所的接口政策。

交易所订阅使用官方交易代码。同一股票相关合约在 Bybit、Gate 或 OKX 的搜索结果按交易所列出，添加其中一行即可锁定该交易所。OKX 的外汇、债券永续只在官方目录列出符合条件的产品时出现。

自动选源行优先采用 5 秒内的 Coinbase 美元现货报价、已映射的 Bybit 合约报价或相应 OKX 报价。主源过期后，从已验证的来源中选择新鲜的 WebSocket 报价；如支持 HTTPS 兜底，再按需查询最新价。指定交易所的行始终在所选交易所内恢复报价。

涨跌幅使用当前价格所属交易所同一产品的 UTC 日开盘价。程序根据交易所消息时间识别 UTC 换日，跨日后昨日基准立即失效，新基准加载完成前显示 `—`。

以上来源均按其公开接口与当前使用条款接入；如果将行情用于商业化产品或再分发，应另外复核各数据提供方届时的许可要求。

## 平台边界

“始终置顶”适用于正常桌面会话。操作系统安全桌面（例如 Windows UAC）、锁屏、独占全屏应用，以及部分 Linux Wayland 合成器可以覆盖或限制普通应用窗口；应用无法绕过这些系统安全边界。Linux 托盘图标依赖桌面环境提供 StatusNotifier/AppIndicator 支持，部分精简 Wayland 环境可能需要对应扩展。未签名的测试安装包也可能触发 Windows SmartScreen 或 macOS Gatekeeper 提示，正式分发时应配置代码签名。

## 开发文档

新的开发 Thread 请从 [`AGENTS.md`](AGENTS.md) 和 [`docs/INDEX.md`](docs/INDEX.md) 开始；当前状态与下一步见 [`docs/CURRENT_STATE.md`](docs/CURRENT_STATE.md)。这些文件是持久化开发上下文，README 继续只承担用户使用说明。

## 许可证

本项目仅按 [GNU General Public License v3.0](LICENSE)（SPDX：`GPL-3.0-only`）授权，不包含“或任何后续版本”选项。
