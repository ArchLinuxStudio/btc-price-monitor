# Engineering Decisions

This document records accepted decisions that a future developer might otherwise “simplify” into a regression. Current work status belongs in [`CURRENT_STATE.md`](CURRENT_STATE.md).

## Dow index and DIA from Eastmoney (2026-12-31)

The request for the Dow and its tracking ETF adds two specific cash instruments. The [Dow Jones Industrial Average](https://www.spglobal.com/spdji/en/indices/equity/dow-jones-industrial-average/) is a price index. [State Street's DIA](https://www.ssga.com/us/en/individual/etfs/state-street-spdr-dow-jones-industrial-average-etf-trust-dia) holds the tracking portfolio. Keep the index in points and the ETF in USD per share. Each has a pinned product ID, drawing key and history key. Do not substitute CFDs, futures, USDT perpetuals or a scaled ETF price.

Use the [Eastmoney website feeds](MARKET_DATA.md#eastmoney-dow-index-and-dia) for both quotes and candles. Public native-client probes returned both exact market identifiers, session opens, timestamps and history without a token or cookies. Yahoo's chart path returned HTTP 403 here. Do not switch providers silently. This website interface has no guaranteed availability, delay or historical depth. Label both rows as delayed, confine requests to those instruments and review licensing before redistribution. Add them to search even while unrelated exchange catalogs are unavailable. Leave existing watchlists and the BTC/ETH defaults alone.

The current UTC day's first regular price is the monitor's reference. Keep the percentage blank until it exists. The chart follows the reported unadjusted candles and uses an exchange-time check on delayed minute bars for replay and pattern detection. Do not project the last close into an overnight candle. Retain the existing zoom and paging controls.

## Select and compare exchange listings

Each 33px quote row uses three columns inside the 208 CSS pixel layout. The left column shows the ticker and its exchange on two lines. The price and UTC-day percentage change sit side by side in separate right-aligned columns.

The user requested that the same trading pair from multiple exchanges can appear side by side. Search offers a row for each verified exchange listing. Its ticker includes the quote currency, with `.P` marking a perpetual contract. The exchange stays visible on the quote row and in the chart. [TradingView spot example](https://www.tradingview.com/symbols/ETHUSDT/?exchange=OKX) · [TradingView perpetual example](https://www.tradingview.com/symbols/ETHUSDT.P/?exchange=OKX)

Saving a listing binds the row to that exchange for prices, daily change and chart history. A bound row can recover through transports supported by its own exchange. Older unbound rows keep automatic source selection and show the active exchange. The canonical product ID still identifies local artwork, while the venue and product ID together distinguish watchlist rows. Confirmed delistings preserve bound rows and their positions. The ANTA legacy exception and the exact provider mappings are documented in [MARKET_DATA.md](MARKET_DATA.md#product-discovery-and-mappings).

## Bitget forex CFD quotes (2026-12-16)

The user requested a free, reliable exchange source for foreign exchange prices. The Bitget CFD market ticker and candle endpoints worked anonymously from the tested network, including with desktop WebView origin headers. The instruments endpoint requires credentials and is excluded. The app never asks for an exchange key. Availability depends on Bitget's access policy and the user's network.

Each selected currency pair is a separate Bitget contract for difference. The exact unsuffixed symbol comes from the ticker list. The monitor displays the bid quoted in the second currency, and charts use the same side. A five-second batch poll keeps the number of current-price requests independent of watchlist length. The provider's daily percentage can use a different timezone, so the monitor uses the UTC-aligned bid candle open. [Bitget CFD market API](https://www.bitget.com/docs/catalog/cfd-market/cfd-market) · [Bitget candlestick timezone behavior](https://www.bitget.com/support/articles/12560603883388)

### Watchlist status during forex breaks (2026-12-20)

The user wants a scheduled forex break to leave the health of active quotes visible. Bitget returned a valid last bid with Friday's timestamp on Sunday. The monitor had treated the old timestamp alone as a feed failure. Require both a known quotation break and continuing per-pair confirmation of a closing bid. Show 休市 on the row, keep the price legible and exclude it from active-market health. The January 2027 [separate indicator decision](#us-stock-session-lamp-2027-01-01) counts confirmed closing quotes as available data for the left lamp. Preserve the exchange timestamp, UTC-day change rules, rate-limit handling and genuine outage warnings. See [market data](MARKET_DATA.md#bitget-forex-cfds) for the session boundaries.

### Bitget forex quote freshness (2026-12-29)

USD/CNH sometimes kept the same quote time for over 40 seconds while every poll succeeded. The initial 30-second limit still caused occasional gray rows and a partial status. On 2026-12-31 the user requested more tolerance. Allow a bid age of 90 seconds for Bitget forex. This covers the observed pauses and expires before USD/CNH reopens after its two-minute daily break.

Keep the user's 12-second limit for loss of valid responses. The monitor and chart apply both limits independently per pair. Accepting the same bid again confirms the feed without advancing the exchange timestamp. The [confirmed break rule](#watchlist-status-during-forex-breaks-2026-12-20) still applies only to the watchlist. Other venues keep their existing thresholds.

## Windows monitor order over borderless games (2026-12-30)

Windows maintains [an order within the topmost group](https://devblogs.microsoft.com/oldnewthing/20051121-10/?p=33263). In Tao 0.35.3, setting the cached always-on-top flag to its existing value skips the native window reorder. A foreground game can therefore stay above a monitor that still has the flag.

Keep the existing Tauri behavior. On Windows, add one [window timer](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-settimer) on the compact monitor's UI thread with a one-second interval. This works independently of WebView timer throttling. Skip hidden, minimized or cloaked monitors. When the native flag is missing, use `HWND_TOPMOST`. When an overlapping topmost foreground window precedes the monitor, move it forward within its group using `HWND_TOP`. Protect overlapping application dialogs, bound the Z-order walk and leave unrelated windows alone. Use [SetWindowPos](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos) without showing, activating, moving or resizing the monitor or reordering its owner.

The check requires no game integration, global input hooks, extra WebView access or new setting. [Exclusive fullscreen](https://devblogs.microsoft.com/directx/demystifying-full-screen-optimizations/) can still bypass ordinary desktop composition. Secure desktops and lock screens remain outside the app's control.

## Watchlist title bar (2026-12-21)

Show the computer's local time after the feed status in 24-hour `HH:mm:ss` format, followed by the month, day and weekday as `MM/DD/周一`. Compute both from the same local timestamp. Update at each second boundary independently of incoming quotes and refresh immediately when the monitor becomes visible. Keep the clock visible even when the watchlist is empty. The separate `Δ UTC+0` label describes the daily change calculation. The chart's time zone setting applies only to the chart.

The user chose the clock over a listing count. Combining quote currencies into `CNH/USDT` looked like a trading pair. A source summary such as `OKX+2` could change with row order or transport fallback. Each quote row already identifies its trading pair and exchange.

## US stock session lamp (2027-01-01)

The left lamp reports quote availability. Keep LIVE when every selected product has a usable price, including confirmed closing prices and valid delayed data. Show PART for a mix of usable and unavailable prices. Keep closure and delay details on their individual rows. A closed exchange can coexist with LIVE, and an open exchange can coexist with OFF.

The separate US market indicator beside the add button uses a single line with 开市, 休市 or —. Keep the market name in its accessible label. Stack the local time above the date to preserve the 208px layout, draggable area and window controls. Green indicates the scheduled regular session. Gray indicates a closed session. A hollow ring means that the session is unavailable. Show a reason only while closed and only on hovering the dot or label with no button held, or on Tab navigation to the lamp. The WebView can restore focus to this first tab stop when the user clicks the title bar. A focus event alone must never trigger the hint. Clicking or dragging elsewhere, leaving the lamp, losing focus or pressing Escape dismisses it.

Keep the hint to the reason alone, such as 元旦休市, 周末休市, 盘前, 已收盘 or 提前收盘. Omit the market name and trading hours.

Use the [NYSE calendar](https://www.nyse.com/trade/hours-calendars) shared with DJIA and DIA. Resolve today's date, midnight and the following midnight in New York, including on daylight saving weekends. The lamp changes at the scheduled open and close. Ignore extended hours and the separate delayed quote tolerances. The watchlist can be empty or offline. The command takes no parameters, has no network access and is restricted to the main window.

## Organize the watchlist with sections (2026-12-20)

Right-clicking a quote offers **添加板块** above that listing. The same action on an empty list creates the first header. A header owns all quotes up to the next header. A listing may also precede the first group. See [TradingView sections](https://cn.tradingview.com/support/solutions/43000615520/).

Each header takes 24px. The chevron toggles the group so a double-click on the name can start editing without moving the target. F2 and the context menu also start editing. Enter or blur commits a nonempty name of up to 60 Unicode code points. Escape or a blank name retains the previous label.

At the user's request a header is an independent divider. Dragging it above or below any visible quote changes membership while preserving the order of all products. The drop indicator follows the target row midpoint. Alt with Up or Down moves one visible row. A divider dropped below a folded header leaves its hidden members in place. Expand a folded group if a newly acquired quote would otherwise disappear. Dragging a listing into a folded group also expands it.

Store section names, order and collapse state locally. Folding keeps all listings subscribed. Removing a header preserves its products, flags and relative order, and expands the preceding section if needed to show them. Only the manager's confirmed clear removes the whole list and its headers.

## Watchlist additions and removal (2026-12-23)

The section add button and **添加品种** on a listing append to the end of that group, just before the next header. Successive additions keep their entry order. The same rule applies to listings above the first header. The title-bar add button appends to the full list. Reveal the target group if folded.

Hovering a quote or focusing its trash button shows the action over the UTC-day change. Both occupy the third grid cell. Keep the percentage in the layout and updating while transparent so leaving the row reveals its latest value. The product icon stays visible, and the flag, symbol, exchange and price retain their positions. A click removes only that listing using the same saved selection and feed update as management. Ignore the second click of a double-click so a newly exposed row stays untouched.

## Chart symbol details (2027-01-02)

Follow the [TradingView symbol details workflow](https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/) with a separate right-hand panel. The toolbar symbol and the information icon open the same view. Keep the table icon for the data window. The summary follows the chart's own price guide and selection, independent of the crosshair. In replay show the revealed price and local description only. At narrow widths the toolbar symbol remains available.

Show one concise Chinese description of the underlying. Prefer local summaries, supplement missing descriptions with validated provider text and fall back to a category explanation. Label perpetuals and distinguish their USDT price from underlying USD capitalization. Only query optional [asset statistics](MARKET_DATA.md#chart-symbol-details) with the panel visible. No new credentials, WebView network origins, stored profile data or monitor connections are required.

## Remember the chart interval (2027-01-01)

The user wants one last selected interval across listings and chart openings. Store the last manual choice locally and reuse it on every monitor activation, including repeated clicks, chart-local switches and application restarts. Before the first choice use the hourly view shown in the user's screenshot. Keep the current view on focus changes, retries and reconnects.

If the exact source lacks the preferred interval, show daily candles temporarily. Restore the preference as soon as a compatible listing opens. Only an explicit interval selection changes the preference, even when the user chooses the daily interval already on screen. The bottom date-range shortcuts continue choosing a resolution for the requested span without replacing that preference.

## Position after changing the chart interval (2027-01-02)

Follow the [TradingView default for resolution changes](https://www.tradingview.com/charting-library-docs/latest/releases/release-notes/#:~:text=By%20default%2C%20the%20library%20resets%20the%20chart%20to%20the%20latest%20data). A manual change to a different interval follows the newest available candle at the saved zoom with the normal right margin. Keeping the [left edge fixed](https://www.tradingview.com/support/solutions/43000740649-how-can-i-keep-chart-position-in-time-after-applying-a-new-interval/) is an optional TradingView setting. A centered daily candle can be weeks behind the latest bar and should never trigger a search for that date when switching to minutes.

Only a deliberate interval change replaces a historical anchor. Preserve position on repeated selection of the current interval, instrument changes, source fallbacks and chart reopenings. Date presets retain their own fitting behavior. After a switch, subsequent panning and date jumps establish a new saved time as usual.

## Remember chart zoom and historical time (2027-01-01)

Keep one local time-axis view across listings, chart openings and restarts. Preserve fractional slot count, including blank space. When inspecting history, pin the real candle closest to the middle of the plot by its UTC open and its horizontal position. A date jump saves its requested time at the center. During restoration, look up the containing bar or nearest available open and continue through ordinary paced history requests as needed. Show the closest loaded range if the source pauses. Keep the requested time and zoom available for the next listing even when this one has a shorter history or less plot space.

An already live-aligned view follows the latest bar at its existing scale. End explicitly returns to that alignment. A user reset clears the saved view and restores the initial latest 120 bars, leaving the chosen interval intact. Hiding the chart, late pages, date presets, replay navigation and automatic price fitting leave the preference alone. Keep every zoom input instantaneous.

## Flag individual watchlist listings

A flag belongs to the listing's stable `productKey`. An automatic row keeps its flag when the live source changes, and separate exchange listings can use different colors. Store flags locally so they survive restarts, reordering, removal and re-adding a listing.

Offer one of seven colors at the left edge of each quote row. Right-click or `Shift+F10` opens the flag menu. `Alt+Enter` (Option+Return on macOS) toggles the flag using red initially and the most recently chosen color thereafter. The flag fits within the existing quote row so the prices and daily changes stay aligned. [TradingView flag interaction](https://www.tradingview.com/blog/en/introducing-flagged-symbols-7443/) · [TradingView color and keyboard behavior](https://www.tradingview.com/blog/en/flagged-lists-improved-9521/) · [TradingView watchlist feature comparison](https://www.tradingview.com/pricing/)

## Decision: License the project under GPL v3 only

**Status:** Accepted implementation default; GPL was explicitly requested, but the exact SPDX variant was not specified

**Context:** The user requested that the About view expose a GPL license. The repository previously had no project-level license file or package metadata, and the request did not specify a GPL version or an “or any later version” grant.

**Decision:** License the project under GNU General Public License version 3 only, identified by the SPDX expression `GPL-3.0-only`. Keep the complete, unmodified GPLv3 text in the root [`LICENSE`](../LICENSE) file; the grant does not include the “or any later version” option.

**Reason:** Distribution needs a concrete license text and SPDX expression. Version 3 is the current GNU GPL text selected for this implementation, and `only` avoids silently granting use under unspecified future license versions; the project owner can explicitly broaden the grant later if desired.

**Rejected alternatives:** `GPL-3.0-or-later`, a shortened or paraphrased license file, and leaving the package metadata unspecified.

**Implications:** Keep the root license, npm and Cargo package metadata, README, and About view consistent. Distribution of binaries or modified versions must follow the GPLv3 terms, including the applicable corresponding-source and notice obligations; third-party components retain their own licenses.

## Decision: Show local circular product icons

**Status:** Accepted; explicit user request on 2026-11-15

**Decision:** Replace the quote-row color marker with a 14px circular product icon and use the same icon before each product in management/search. Bundle identity-verified SVG/PNG/JPEG/WebP/ICO artwork locally and map by exact canonical product ID. Following the user's MU.P coverage feedback, audit the whole supported exchange catalog and cover crypto, underlying companies and fund issuers broadly. Coinbase crypto artwork is matched by official currency UUID; regional company aliases and funds require explicit identity/source records. Keep deterministic two-character badges only for unverified/new products or failed images. Crypto and stock-perpetual identities remain separate; a shared display ticker is not enough to select a logo.

OKX artwork is matched to the exact spot or swap instrument and the exchange's named currency record or asset page. Commodity contracts can use the exchange's illustration. A shared canonical row with conflicting issuer identities across providers keeps its code badge.

**Implications:** Keep the 208 CSS pixel layout, 33px quote rows, 28px management rows and existing native height/footer rules. Preserve visible `.P` labeling, accessible product names and row dragging; icons are decorative, have no tooltip and cannot be dragged independently. Transparent white artwork uses a documented dark circle for contrast. Add no runtime logo service, API key, CSP origin or dependency. Vendored artwork and its source/license notices are copied by the static frontend build; icon coverage does not limit selectable products. `icons:generate` regenerates the static module from local maps; `icons:audit` reports real-catalog coverage separately from source availability. Do not count generated name tiles as brand artwork, and do not substitute a similarly named asset to inflate coverage.

## Decision: Keep Tauri 2 with a static frontend

**Status:** Accepted

**Context:** The product is a tiny cross-platform desktop overlay with native tray/window behavior.

**Decision:** Use Tauri 2/Rust plus static HTML/CSS and browser-native ES modules emitted from TypeScript. Do not add a frontend framework, bundler, or server without a concrete need.

**Reason:** System WebViews and a small Rust shell provide the required tray, always-on-top, taskbar/Dock, and packaging behavior with lower runtime/packaging overhead than Electron.

**Rejected alternatives:** An Electron rewrite (whose proposal used TypeScript) was considered before the Rust toolchain was available. Qt/PySide was also considered. Neither offered enough benefit to justify a larger runtime and a three-platform rewrite.

**Implications:** Framework migration requires explicit user approval plus evidence on size, memory, signing, release maintenance, and platform behavior.

## Decision: Use strict TypeScript as a source-language-only migration

**Status:** Accepted; explicit user request

**Context:** The user requested converting the existing JavaScript frontend to TypeScript while leaving features, UI, and Rust unchanged.

**Decision:** Author frontend modules and Node tests in strict TypeScript. Use `tsc` only to erase types and emit native ES modules into ignored `dist/`; copy or inject local HTML, CSS, icon, and license assets through `scripts/frontend.ts`. Use `tsx` only to execute TypeScript tests and build tooling.

**Reason:** This adds compile-time contracts at storage/network/DOM/IPC boundaries without introducing a framework, bundling, a development origin, or a different browser module graph.

**Rejected alternatives:** Vite or another bundler for this migration, framework adoption, direct WebView execution of TypeScript, and changes to the Rust shell.

**Implications:** Source imports used by the browser retain `.js` specifiers so emitted modules resolve natively. Tauri serves/packages `dist/`, `npm run check` must typecheck and emit before delivery, and generated output must not be committed.

## Decision: Preserve the compact 208px design

**Status:** Updated on 2026-12-21 at the user's request.

The user wanted the smallest increase in font and interface size. After an initial one-pixel increase, the user requested two additional logical pixels. The monitor is now 211 logical pixels wide, giving a shared WebView scale of `211/208`. Apply it once at startup to the monitor, chart, settings and About. Keep drawing coordinates and chart input in CSS pixels. The configured window dimensions round up to whole logical pixels. Compute dynamic height from the complete CSS layout before applying the scale to avoid accumulating rounding errors on long lists.

**Context:** Earlier `372×188` and `264×92` designs were rejected as too large/wide. The user repeatedly asked for a compact, modern, premium-looking monitor without extreme-price whitespace.

**Decision:** Keep the `208×136` CSS layout for the default BTC/ETH view, including its `44px` footer. At the current WebView scale this occupies `211×138` pixels at 100% display scaling. Startup fits visible quotes, section headers and the footer to the current monitor's remaining work area. Five or more visible quotes expose a bottom handle for manual adjustments within that limit. Longer watchlists remain available through internal scrolling. At the user's request on 2026-12-21, opening management keeps the current window height, including any manual adjustment. The manager temporarily replaces the quotes and footer. Search results, catalog refreshes and clear confirmation used to change the window height while the user was working. They now use the existing space and long lists scroll internally.

**Reason:** The accepted practical display range is BTC in the hundreds of thousands and ETH in the tens of thousands; verified current boundaries include `$999,999.99`, `$99,999.99`, and `−99.99%` without collision.

**Rejected alternatives:** Restoring the old large-card design, changing width, allowing expansion beyond the current screen work area, reserving width for unrealistic extremes, or placing permanent delete controls in every quote row. The compact system-status footer is separately authorized by the 2026-11-10 request.

**Implications:** Internal scrolling remains whenever content actually overflows. Layout changes require a real rendered image when presenting a prototype. Native layout acceptance includes manual resizing, fixed width and stable height when opening management. Effective 2026-09-10, provide a local installer for the user to verify those interactions, following the non-disruptive validation decision below. Automated checks must not take over the user's desktop, and browser evidence alone must not be labeled native acceptance.

## Decision: Compact per-second local system status

**Status:** Accepted. Updated on 2026-12-21 to group readings by device and highlight abnormal readings.

Keep the `44px` footer and the 208 CSS pixel layout width. Use a distinct summary row for upload, download and memory. Separate CPU and GPU into left and right columns with each fan below its processor. Use 10px readings and 9px hardware labels. Reserve the bottom 7px for the resize handle. Only visible network rates omit the space before the unit. Hide the footer during management so the list can use that space.

Apply visual thresholds to rounded values. Amber and red start at 90% and 98% for utilization, 80°C and 90°C for CPU and GPU, and 60°C and 70°C for memory. These are display defaults. Device limits vary. Only flag zero RPM in red when that processor's displayed temperature is at least 80°C. Idle traffic, high throughput and a stopped fan at low temperature can all be normal. A missing reading starts gray. Once a value has been seen, use an orange dash for interruptions until data returns. Include the state in the accessible group label.

Rust samples on background workers once per second. Main-window polling reads only the latest cached sample, with one request in flight. Report the highest valid current RPM from the selected device's identified fans. Preserve reported zero. Display `—` for failed, stale or unsupported readings. Exclude pump headers, target RPM and percentage controls. Keep all GPU readings on the same adapter. The app never sets fan speeds.

**Semantics:** Upload/download mean measured transmit/receive throughput of included network interfaces (including local-network traffic), not a bandwidth speed test. Both directions share the same refresh and actual elapsed interval; new/removed interfaces and reset counters cannot create spikes, and a counter reset in one direction does not hide the other. CPU is total CPU utilization, memory is used physical memory divided by total, and GPU readings come from the same selected supported device. Sensor values require explicit CPU/DIMM/GPU identity; do not substitute ACPI thermal zones, motherboard temperatures or GPU VRAM temperature for system RAM temperature. Unavailable sensors remain unavailable.

**Temperature collection update (2026-11-13):** The user requested actual CPU and RAM temperature collection after diagnosis showed that relying on an existing WMI monitor was insufficient. Windows bundles a small .NET Framework 4.7.2 helper using pinned LibreHardwareMonitorLib 0.9.6. It opens the installed PawnIO driver and samples only CPU and memory, with one hidden persistent process and private standard-I/O pipes. No third-party monitor application is required. Existing WMI providers remain a fallback; other OS backends remain unchanged.

**Installation/elevation update (2026-11-14):** After confirming CPU readings work, the user explicitly requested default administrator startup and bundling PawnIO so users do not install it separately. Windows release builds embed `requireAdministrator` with `uiAccess=false`; normal shell startup uses the standard Windows UAC consent flow. Debug/unit-test builds remain unelevated to keep development checks non-disruptive. Windows packaging now installs per-machine under Program Files and includes the pinned official PawnIO setup dependency. The installer handles missing/outdated driver installation; runtime sampling does not install/repair drivers, alter driver ACLs or disable Windows security. Settings no longer directs users to a manual driver download. This supersedes the earlier manual-driver/manual-elevation policy, not the no-agent-installer-testing preference.

Windows login autostart uses a current-user InteractiveToken scheduled task at highest available run level, with no stored password and no SYSTEM service. It remains opt-in; an existing enabled legacy HKCU Run entry migrates to the task when the upgraded app starts. New/disabled users are not opted in. Elevated persistent tasks must target the protected Program Files installation, never a user-writable development checkout. Uninstall removes only this product's matching tasks; the shared PawnIO dependency remains installed for other software.

Only actual sensor readings count: CPU distance-to-TjMax and DIMM alarm thresholds/resolution are excluded. RAM uses the highest readable DIMM temperature, not a promise that every DIMM supports it. Helper readings expire after three seconds, blocked helpers are terminated, restarts are paced, and parent pipe closure ends the helper. Temperature failures cannot block network/utilization/GPU sampling. Settings distinguishes missing component/driver, permission requirements, unreadable sensors and transient failure.

**Implications:** Keep Rust height calculations, static Tauri height, CSS footer budget and geometry tests synchronized. Add no CSP origins, broad window permissions, frontend dependencies or market-feed reconnections. User-performed native/runtime acceptance remains separate from headless layout and read-only sampler verification.

## Decision: Separate real-USD crypto spot from explicitly labeled USDT products

**Status:** Accepted; amended by explicit user requests on 2026-08-29 and 2026-11-17

**Context:** The user originally required true USD and a UTC+0 daily basis. The user later explicitly allowed USDT-settled perpetual contracts for stock-related products, while clarifying that the integration must cover dynamic exchange catalogs rather than hard-code MU.

**Decision:** Existing crypto USD spot remains true USD. The user separately approved both OKX crypto USDT spot and crypto USDT perpetuals, alongside the requested TradFi integration. Display the quote currency in the trading pair and append `.P` for perpetuals. Retain the official crypto/equity/commodity/forex/bond class and never describe a TradFi perpetual as direct ownership. Compute change from the displayed exchange product's own current UTC-day open in every class.

**Reason:** Explicit product labeling accepts the requested derivative without pretending USDT is fiat USD. Rolling 24-hour values and cross-exchange price/open combinations still answer a different question or introduce artificial change.

**Rejected alternatives:** Silent USDT/USDC substitution for crypto spot, calling a perpetual a stock holding, hard-coding MU, provider 24-hour percentage fields, local-time midnight, guessed aliases, and cross-exchange mixing.

**Implications:** If the selected source has no current-day open, show `—`. Search/persistence/UI must preserve product class and quote currency. Any change to this semantic must update market-data tests first.

## OKX pre-listing reference history (2026-12-29)

The user requested earlier history for OKX TradFi contracts when the exchange supplies it. Enable the [OKX chart reference series](MARKET_DATA.md#okx-tradfi-reference-history) by default for exact supported TradFi perpetual mappings. Store the chart setting under `crypto-top.chart-reference-history.v1`. Changing it reloads the selected chart and ends any replay. Keep the switch out of all other markets.

Preserve traded candles and all live data sources. Only request the earlier series after confirming the trading history boundary. Shade the reference range, identify adjusted prices on inspection and replay, omit quantity and avoid a change calculation from the final reference close to the first traded bar. Price indicators may use the additional history. Keep these forward-adjusted prices in memory so corporate actions cannot leave stale adjusted ranges in the contract cache. Missing or unavailable reference history must never replace traded bars or cause a switch to another venue.

## Decision: Add exact public OKX products without changing real-USD rows

**Status:** Accepted; explicit OKX integration request and approval of both crypto product types

**Decision:** Discover live, normal OKX crypto USDT spot and linear USDT crypto/TradFi swaps through independent public instrument catalogs. Preserve official `instCategory` and `instId`. Use distinct semantic IDs for crypto spot, crypto perpetual, commodity, forex and bond; merge equity coverage with Bybit/Gate only for the same canonical ticker, class, market type and quote currency. A failed directory preserves saved mappings; successful OKX disappearance clears its mapping but keeps the selected row/order. BTC/ETH real-USD defaults are separate, removable listings.

Use standard-port `wss://ws.okx.com/ws/v5/public` tickers, raw text heartbeat and per-instrument subscription acknowledgements, plus same-source ticker fallback and UTC `1Dutc` opens. The chart uses the exact selected instrument for history, recent OHLC and live quotes, with exclusive older cursors and existing cooldown/cancellation rules. Only the exact `https://www.okx.com` and `wss://ws.okx.com` origins are added; no key, proxy, native permission, framework or bundler is needed. Headless Tauri-origin/CSP evidence is separate from native platform acceptance.

**Reason:** The [OKX V5 documentation](https://www.okx.com/docs-v5/en/) and [change log](https://www.okx.com/docs-v5/log_en/) distinguish these products from its combined USD/USDC book. The user's explicit USDT approval allows separate labeled products, not a silent replacement for existing fiat-USD quotes. Runtime catalogs determine availability, including whether forex/bond instruments actually exist.

**Rejected alternatives:** Mapping OKX USDT or combined USD/USDC prices into real-USD rows; inventing symbols from another provider's ticker; flattening TradFi into crypto; using rolling 24-hour change or UTC+8 daily candles; connecting through retiring port 8443; removing persisted rows after a transient directory failure; claiming complete logo coverage for new products without verified artwork.

**Implications:** Preserve exact catalog mappings across the chart boundary, including valid Bybit aliases such as the `AMDSTOCKUSDT` regression fixture instead of reconstructing `${ticker}USDT`. Keep strict envelope/class validation and Gate's canonical mapping rule. Tests cover category separation, persistence/delisting, source-specific UTC rollover, subscription ACK/error/heartbeat, history cursors and exact current-price fallback.

## Decision: Product-specific hot sources with exact mappings

**Status:** Accepted

**Context:** Reliability requires independent live providers, but custom symbols differ between exchanges and can contain aliases or colon formats.

**Decision:** Automatic rows keep eligible exchanges hot for their approved products. Prefer recent Coinbase for USD spot, then Bybit where mapped, otherwise OKX where mapped, followed by the newest healthy WebSocket and then a supported source-specific REST quote. A bound row requests only its exchange's verified instrument, sharing an active subscription where possible.

**Reason:** Hot sockets fail over without a post-failure handshake. Exact catalogs/mappings prevent bad subscriptions such as assumed `${symbol}/USD` pairs.

**Rejected alternatives:** Cross-exchange averaging, guessed symbols, REST-only polling, and letting a recent REST response outrank healthy WebSockets.

**Implications:** Coinbase covers every selectable USD spot product. Bybit, Gate and OKX contribute equity-class perpetuals; matching canonical identity combines coverage without equating aliases. Other OKX classes retain separate product IDs. Bitstamp can enrich exact USD-spot catalog intersections; Kraken/Bitfinex custom coverage remains disabled until an official browser-safe exact directory exists.

## Decision: Do not add weak sources merely to increase the count

**Status:** Revisit later only after fresh research

**Context:** Candidate-source behavior and policies can change; the following conclusions are a 2026-08 research snapshot, not permanent external facts.

**Decision:** The following were not added:

- Binance: its mainstream high-frequency crypto pairs are USDT, so it was not suitable as a silent replacement for true-USD crypto spot. This older conclusion does not prohibit explicitly labeled stock-related USDT perpetuals; Bybit/Gate were selected for the current implementation because their live public directories and browser paths were verified for this product class.
- Crypto.com: the API's “USD” represented a renamed stablecoin bundle rather than strict fiat USD.
- Gemini: a new public multi-product WebSocket was promising, but documented versus live candle timeframe values (`1d`/`1day`) differed.
- Coin Metrics Community: aggregated reference methodology could include stablecoin conversion and its free license was not a clean general redistribution fit.
- CoinGecko/CoinPaprika: slower free refresh and licensing/rate-limit tradeoffs.
- CoinCap/Pyth: key requirements conflicted with the user-keyless constraint.
- DIA: roughly minute/120-second refresh was too slow for a real-time monitor.

**Reason:** Reliability is not improved by a semantically weaker, slow, licensed, or soon-to-be-keyed source presented as equivalent.

**Implications:** Reconsider only with current official documentation, live Tauri-origin tests, and explicit user acceptance of any proxy/aggregation/key/license/latency tradeoff.

## Per-game NVIDIA presentation (2026-12-30)

The user requested an optional Windows Settings control alongside the existing independent window-order timer. [Project Zomboid and World of Tanks](KNOWN_ISSUES.md#windows-games-covering-the-monitor) behaved differently with the driver on Auto. Keep working games unchanged. Do not apply profiles at startup, on detection or when a game regains focus.

Use [NVIDIA DRS](https://docs.nvidia.com/nvapi/group__drsapi.html) only for the selected existing game profile's [Vulkan/OpenGL present method](https://github.com/NVIDIA/nvapi/blob/main/NvApiDriverSettings.h). Display all shared executable names and warn about flicker, tearing and stutter before confirmation. Reject ambiguous profiles. This does not require game injection, new services or changes to refresh rate, VSync, frame caps or the global driver profile.

Before enabling layered DXGI, atomically record profile identity, application names, effective mode and whether a user override existed in `game-compat-v1.json` under the app's local data directory. The driver retains the choice. On restore, write the previous explicit value or remove this override to resume inheritance or the vendor default. Verify from a new session before deleting the record. Retain the record if verification fails. If an external change supersedes the override, offer only local record removal. Allow restoration with the game closed.

## Recover market connections when the Windows proxy starts late (2026-12-30)

The Windows login task can start before the user's proxy. The locked reqwest client reads system proxy settings at construction. Reusing its clones on every reconnect could keep both HTTPS and WebSocket upgrades on the startup route for the whole process lifetime. The observed monitor was attempting direct HTTPS while a newly constructed client received quotes through the available network.

Leave the login task and startup timing unchanged. Check the current user's proxy switch, server and bypass list from the native market layer. Share a three-second check interval across active feeds, directories and chart requests. Rebuild the verified HTTPS client only for changed or previously unknown settings. Compare settings on both sides of construction and retain the last working configuration on read or build errors. Let reqwest apply its normal proxy and TLS rules. Never persist or log proxy values.

Each active feed retires workers using the old client, including any sleeping in reconnect backoff. Keep product bindings, revision, quote ages, daily opens, request pacing and existing cooldowns. A separate monitor retry covers rejected IPC start and control commands. An accepted snapshot with missing prices is a functioning channel, so the native network retry policy still applies.

## Decision: Run the market engine in Rust (2026-12-27)

The second migration phase moves the public directories, socket protocols, bid polling, ticker fallback, daily opens, selection and candle transport into the existing Tauri process. Each window receives a typed channel of display snapshots. The monitor can replace its watchlist or reconnect. The chart has one exact instrument and can cancel individual history requests. Both reuse a native HTTPS client. Dropping a session cancels its workers. Display-only reorders preserve sockets and per-instrument state.

The previous WebView CORS design is superseded. WebView connections are limited to local content and IPC. Only native code selects a remote endpoint. Use fixed public HTTPS/WSS addresses, certificate verification, a checked WebSocket upgrade, system proxy support and no redirects. No generic request command, account access or API keys. Keep the approved product coverage and exact exchange semantics. Moving transport does not authorize adding Bitfinex REST or other new data sources.

During Windows verification the direct client failed to receive prices while the system network worked. Sharing the proxy-aware HTTPS client for both transports restored all seven WebSocket feeds and all five chart sources. The bundled TLS roots and supported system proxy formats may differ from local browser settings.

TypeScript keeps presentation, chart interaction, live OHLC reconciliation, demand scheduling and the existing SQLite/import adapter. The old transport in `tests/reference/` is an offline comparison target excluded from the desktop build. Icon tooling retains a standalone directory reader under `scripts/catalog/`.

## Decision: Closing hides; tray Quit exits

**Status:** Accepted; explicit user requirement

**Context:** The compact monitor must not occupy taskbar/Dock space and should remain available from the notification area. The chart has its own normal-window exception, explicitly requested on 2026-11-16.

**Decision:** Start with the floating window visible, keep a tray icon, hide on close/Alt+F4, and exit only from the tray Quit command.

**Reason:** This matches the expected resident-monitor model while preserving an explicit process-exit path.

**Rejected alternatives:** Permanent taskbar/Dock presence for the compact monitor, default silent startup with no visible monitor, or treating the close button as process termination.

**Implications:** Do not promise that hidden WebViews process every tick on every OS; promise that the process stays resident and reconnects/continues when restored.

## Decision: Add tray settings with opt-in login autostart

**Windows custom installations · 2026-12-16**  For installs outside the system Program Files roots, NSIS also extracts the packaged monitor and temperature runtime to the fixed 64-bit `Program Files\Crypto Top Startup` directory. A custom folder may allow ordinary users to replace files. The elevated login task therefore uses the protected executable and its working directory. A machine-level installation record binds the custom executable to this copy. Both processes use the same per-user registration. Installation alone leaves the switch off for new users.

**Status:** Accepted; explicit user request on 2026-11-10

**Context:** The user requested a Settings item in the tray context menu, opening a settings interface whose first option is automatic startup.

**Decision:** Reuse one hidden, decorated `427×285` local `settings` WebView. The tray item centers, shows and focuses it; closing hides it. Its accessible “开机自动启动” switch controls automatic launch when the current user logs in. Keep the normal visible-monitor startup behavior. Use narrow current-user OS registration behind two settings-only native commands, with macOS LaunchAgent to retain macOS 12 compatibility. Since the 2026-11-14 administrator-startup request, Windows uses a highest-level InteractiveToken scheduled task; the fixed PowerShell COM adapter receives executable paths as data. Escape Linux desktop-entry Exec values and serialize macOS ProgramArguments as plist data. Installation/startup never enables a new preference; only an existing explicit Windows opt-in migrates from HKCU Run. Read OS state on opening/focus and after changes; serialize operations and show recoverable errors.

**Reason:** The system registration persists the actual preference across restarts without maintaining a potentially stale second boolean in localStorage. Native caller checks and an isolated capability keep this OS-changing operation out of the monitor, chart and About pages. A separate settings window preserves the monitor's fixed layout.

**Dependency choice:** The initial source review found that the Tauri-2.11-compatible autostart plugin delegates to `auto-launch` 0.5, whose Windows/Linux templates insert executable paths without quoting and whose macOS template omits XML escaping; `auto-launch` 0.6 retained raw Windows/Linux interpolation. A small native backend keeps executable paths as data without vendoring or upgrading Tauri. Windows now uses the system Task Scheduler COM interface through fixed PowerShell code; no frontend plugin permission is added.

**Implications:** Autostart means user login, not a service running before login. Windows runs a restricted current-user task with highest privileges. It targets the Program Files installation or the protected login copy for a custom path. Linux uses a desktop autostart entry and macOS uses a user LaunchAgent. Enable from the installed location; moving an AppImage requires re-registering it. OS policy or a separate system startup override can still prevent launch. Keep settings assets, native commands, capability, static build copying and behavior tests synchronized. Do not grant direct plugin commands, add a bundler, change market feeds/CSP, or add unrelated preferences. Interactive startup/installed-package acceptance remains user-performed.

## Decision: Use a compact local About window with a scoped repository opener

**Status:** Accepted; updated by explicit user request on 2026-08-30

**Context:** The original About design displayed the complete repository address and an expandable copy of the full GPL text without any script or native capability. The user subsequently requested a more compact layout, removal of the full GPL text, and a GitHub icon that opens the repository.

**Decision:** Pre-create one hidden, fixed `325×285` `about` WebView from local assets, show/center/focus it from a normal tray item, and hide/reuse it on close. Inject only the application version from `tauri.conf.json`; show the canonical icon, a concise `GPL-3.0-only` notice, and one accessible GitHub icon button. The button uses Tauri's opener plugin through a separate `about` capability scoped to the exact canonical repository URL. Continue copying `assets/app-icon.svg` and the complete `LICENSE.txt`, and keep the root `LICENSE` configured as the bundle license file.

**Reason:** The revised layout matches the user's explicit request while preserving deterministic local presentation and complete license delivery in the source and packaged artifacts. A dedicated exact-URL permission opens the repository in the system browser without granting general navigation, changing CSP origins, or exposing the main monitor's commands.

**Rejected alternatives:** The superseded full-address/full-license overlay, platform-native `PredefinedMenuItem::about`, hard-coding a second version string, duplicating the icon source, ordinary WebView navigation, `opener:default`, wildcard URL scope, or granting About the main monitor capability.

**Implications:** Keep `src/about.html`, `src/about.ts`, `scripts/frontend.ts`, the exact repository URL capability, Tauri version/bundle metadata, `LICENSE`, and the canonical icon synchronized. The full license remains in the root source, frontend distribution, and applicable installers rather than the About viewport. The About window must not change the main monitor's fixed width contract, CSP origins, taskbar/Dock policy, or tray-only exit contract.

## Decision: Do not cap the watchlist; screen-bound manual quote height

**Status:** Accepted; amended by explicit user request on 2026-08-31

**Context:** The original implementation fixed BTC/ETH and limited the user to six custom products. The user explicitly removed that product-count limit and accepted arbitrarily long lists without deriving a selection cap from screen boundaries.

**Decision:** Allow any number of supported products, including zero. As of 2026-12-03, BTC/USD and ETH/USD are removable first-run defaults. Save an explicit empty array after the last removal or a confirmed clear. The empty monitor uses one row for adding products. Persistence validates and deduplicates every entry without truncating the list; search add actions never become disabled because of selected count. At each process launch, including login, fit the window to the restored rows and the footer, up to the current display’s work-area bottom. Apply the same fit after each successful addition, including when the user has manually shortened the list. Opening and closing management or reordering rows preserves the session height. The bottom handle supports manual adjustments within the content and work-area limits. Additional quote and management rows remain available through internal scrolling. Frontend IPC sends the visible quote and header counts while Rust owns the content/work-area clamp.

**Reason:** Selection capacity and screen-filling manual height are direct user requirements and must not be coupled to the former eight-row geometry. Validation, free REST concurrency control, and exact provider-symbol rules still protect data quality and load; native content/work-area sizing keeps the IPC permission narrow without discarding selected products or extending the window past the usable screen.

**Rejected alternatives:** Any fixed selected-item cap, silently truncating persisted products, disabling search results because the list is “full,” retaining the eight-row/`290px` manual ceiling, unbounded automatic desktop expansion, general OS resizing, and exposing arbitrary frontend width/height control or set-size permissions.

**Implications:** No `MAX_PRODUCTS`-style application constant, persistence truncation, eight-row frontend saturation, or static main-window `maxHeight` may return. Use `26 + 44 + 33 × visible quote rows + 24 × headers` for content height. Count the empty-list add button as one quote row. Keep the screen-bounded startup fit, stable window height during management, overflow accessibility, layout commands, Rust content/work-area clamps, Tauri width limits and README behavior synchronized. The dragged preference is session-only and is clamped again after product changes or monitor/work-area changes.

## Decision: Every quote row is reorderable without reconnecting market feeds

**Status:** Accepted; explicit user requirement on 2026-08-31

**Context:** The user requested drag ordering directly in the main quote view. The prior persistence normalizer always restored BTC/ETH to the first two positions, and `PriceFeed.setProducts` treats array-order changes as subscription changes that would unnecessarily restart every socket.

**Decision:** Every row can be reordered and removed, including older BTC and ETH entries carrying the legacy `fixed` flag. Use delegated HTML5 drag/drop with before/after insertion indicators, edge auto-scroll, unified cancellation cleanup, and `Alt+ArrowUp/Down` as the keyboard equivalent. Persist only after a successful order change and rebuild the quote DOM while retaining scroll/focus; do not call `PriceFeed.setProducts` for a display-only reorder. Preserve all valid rows in their stored order even if one or both default products are absent.

**Reason:** Direct row dragging matches the requested surface, the pure reorder helper makes index correction and persistence testable, and keeping the existing feed connections alive avoids visible data interruption for a presentation-only change. Keyboard ordering and live position announcements preserve access without taking ordinary Arrow keys away from scrolling.

**Rejected alternatives:** Keeping BTC/ETH permanently first, limiting ordering to the management view, restarting market sockets after every move, exposing a native/general resize or drag permission, and whole-row custom Pointer Events that conflict with vertical scrolling. A dedicated touch drag handle may be reconsidered only if touch support is requested.

**Implications:** Main-window `dragDropEnabled` is false because Tauri's native file-drop integration intercepts frontend HTML5 drag events on Windows; page-level external-drop guards are therefore required. Keep row `draggable`/list semantics, drop indicators, keyboard shortcuts, focus/live announcements, reorder tests for default and custom products, stored-order round trips, title-bar dragging, bottom height resizing, and the absence of a reorder-time `feed.setProducts` call synchronized.

## Decision: Use one exact-source, work-area-maximized candlestick window

**Status:** Accepted; explicit user requirements on 2026-09-01 and 2026-09-02, with normal window controls/switching requested on 2026-11-16

**Context:** The user requested a first basic candlestick viewer opened from a main quote row, with selectable candle length, while the compact main interface stays visible. Opening in fullscreen by default would conflict with that coexistence requirement on some platforms, and borrowing history from a different exchange would violate the existing same-source market-data contract.

**Decision:** Pre-create one hidden, decorated `chart` WebView and reuse it with the window-management behavior below. A row click or `Enter`/`Space` activation snapshots the validated product plus that row's current `DisplayQuote.marketSource`; Rust stores a byte-bounded opaque JSON selection and shows the chart on the system's primary display. On a new opening the chart maximizes within its work area with `fullscreen: false` and `alwaysOnTop: false`. The fixed-width monitor is never hidden and retains its existing always-on-top behavior. The static local chart uses a DPI-aware `<canvas>`, no framework/CDN/runtime dependency, and five interval shortcuts plus a source-aware selector for additional intervals. It requests exact-source history for Coinbase real-USD spot, Bybit/Gate stock-related perpetuals, OKX USDT spot and perpetuals, and Bitget forex CFDs. Wheel, trackpad and keyboard inputs zoom around an anchor down to 12 candle slots. Primary-pointer drag and focused-canvas keys pan. Default/reset range and bounded older-history loading follow the subsequent zoom decision. If the active quote source is Kraken, Bitstamp, Bitfinex, or unavailable, show an explicit unsupported/unavailable state rather than substituting another source or fabricating gaps. Closing the chart hides it for reuse and returns focus to the main monitor.

**Window-management update (2026-11-16):** The user could not recover the chart after switching applications. This supersedes the original undecorated/taskbar-hidden chart envelope: use a decorated, taskbar-visible chart with native minimize/maximize/close controls. The 2026-11-26 layout revision assigns all caption buttons to the system title bar. Minimize preserves the taskbar entry; close or Alt+F4 hides the reusable chart and returns to the monitor. Track whether the chart is logically open so minimizing/app switching does not count as closing, and activating another quote in an already-open chart preserves its restored size. A new opening maximizes the chart. On macOS, use Regular activation while the chart is open/minimized, restore it on Dock reopen, and return to Accessory after closing it. This is the explicit chart exception to the compact monitor's taskbar/Dock rule. The chart has a scoped close command for its Escape shortcut.

On 2026-12-02 the user specified that every quote activation should show the chart on the system's primary display, wherever the compact monitor sits. If the open chart has moved to another display, return it to the primary display in its maximized or restored state. A restored chart already on the primary display keeps its size when the user selects another quote.

**Fullscreen shortcut (2026-12-26)**

F11 toggles native fullscreen in the existing chart window. Limit this command to the chart and query the operating system on each press so native controls and the keyboard agree. Ignore key repeats. Escape first dismisses a menu, editing session, tool or selection. When idle, Escape exits fullscreen and leaves the chart running. Another press in windowed mode hides it. Exit fullscreen when hiding or moving the chart back to the primary display. A fresh opening still maximizes within the work area.

**Reason:** A normal maximized window provides the requested chart-sized surface without moving macOS into a separate fullscreen Space or covering the always-on-top monitor. Freezing the displayed quote's exchange preserves semantic honesty: the chart, source badge, product class, and price row all describe the same market. A local canvas keeps the existing small static architecture and exact CSP.

**Rejected alternatives:** Hiding/replacing the main monitor; automatic fullscreen on open; opening one chart per row; dynamically creating frontend windows; embedding a remote chart or adding a charting framework/CDN/bundler; giving the frontend arbitrary create/resize/maximize/fullscreen permissions; unbounded/infinite-scroll history fetches during pan; defaulting unsupported sources to Coinbase; mixing spot and perpetual history; synthesizing missing candles; or reconnecting `PriceFeed` merely to open a display-only view.

**Implications:** `main` receives only the fixed `show_chart_window` command in addition to its existing capability. `chart` uses scoped commands for selection, title, closing and fullscreen plus fixed-event listen/unlisten. Rust alone owns placement and maximization. The versioned selection is validated on both frontend boundaries, remote text remains text-only, external drops are prevented, interval changes abort obsolete requests, and sparse valid provider history remains sparse. Viewport math stays pure/tested and in candle units, while the renderer clips partially visible candles and derives price/time axes plus non-live accessible summaries from the current visible range. Product/interval reload and window hiding cancel drag and reset the viewport. Keep `chart.*`, `chart-viewport.ts`, `chart-navigation.ts`, `candle-history.ts`, `chart-selection.ts`, the three window configurations/capabilities, provider documentation, and their focused TypeScript/Rust/static tests synchronized. The original chart reused the three existing HTTPS origins; the separately approved OKX integration adds only its exact market origins for both monitor and chart.

## Chart appearance and local snapshots (2026-12-31)

Use the [candlestick options](https://www.tradingview.com/support/solutions/43000745269-introduction-to-candlestick-charts-and-patterns/), [canvas controls](https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/) and [snapshot workflow](https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/) as references. Alt/Option+O previews a bounded palette and style selection. Keep black toolbars and charcoal paper as the dark default. Separate settings and named appearance templates by theme under `crypto-top.chart-appearance.{dark,light}.v1`. Only Apply commits them. Cancel restores the applied version. Existing grid visibility switches, indicator templates, chart types and saved drawings stay independent.

Ordinary candles optionally use the preceding close from the same trading or reference series. Their body still spans open to close. Hollow candles retain their prior-close rule. Volume direction continues to compare each bar's open and close. Draw borders inside sufficiently large bodies, preserve one-device-pixel alignment and exclude wicks from painted geometry only when hidden. These controls change neither raw data nor scale, quote freshness, market subscriptions or UTC-day change.

Alt/Option+S pauses replay and captures the visible chart layers at backing resolution. Include source, interval, instrument, time zone, capture time or replay position and applicable quote or reference status. Render committed drawings without handles and reflow price ticks when fixed cross-line markers are omitted. A snapshot excludes floating controls and the moving crosshair. Preview stays frozen until refresh or an option change. The user can copy the PNG via the system WebView's image clipboard API or request a local download via a temporary blob URL. No automatic upload, screenshot permission, general filesystem access or additional dependency is needed.

## Replay trading practice (2026-12-31)

The reference is [TradingView's historical trading workflow](https://www.tradingview.com/support/solutions/43000691889-learn-to-trade-on-historical-data/). Practice uses the chart's existing frozen replay. Alt/Option+T starts at the recent preset or toggles the panel in a running replay. A chart context action starts from a specific closed trading bar. The panel can be closed independently of the practice session. All fills, drawings for simulated positions and results stay in memory until replay ends. Only the show-marks and pause-on-trigger preferences persist. There is no account, order API or additional market request.

The simulation models one long or short position in underlying units. Manual transactions execute at the current replay close. Reversal closes first and opens in the opposite direction with the same size and fee rate, clearing both protective levels. Reference candles cannot fill. The final bar allows closing an existing position. Each side costs price × quantity × fee percent / 100. Floating results deduct the entry fee. Closed results deduct both fees. FX uses base currency units and reports in the quote currency, while the index uses a point multiple. The linear model omits spread, slippage, leverage, contract multipliers and financing.

Stop and target prices can be entered directly or converted once from a distance to the current close. A chart menu action only populates a field. A confirmed change takes effect on the next candle. Examine all intervening bars in order, even on a calendar jump. Check the open first and fill gaps at that open. Otherwise fill at the touched level and choose the stop if the OHLC range cannot resolve which came first. Timed playback pauses on protective fills by default. Manual jumps retain the requested destination.

Rewind hides later actions, markers and results. Forward navigation restores them until a valid new action or an undo replaces that part of the timeline. Undo removes the last visible manual instruction and evaluates any restored protective levels again. The report counts flat trades in the win-rate denominator. Drawdown is the largest decline in cumulative realized net results from a running peak starting at zero. Selecting a trade pans without changing bar spacing. The explicit copy action includes all currently revealed closed trades, in order, with UTC candle opening times.

## Price distributions and key levels (2026-12-31)

The chart adds local adaptations of [volume profiles](https://www.tradingview.com/support/solutions/43000502040-volume-profile-indicators-basic-concepts/), [fixed ranges](https://www.tradingview.com/support/solutions/43000707985-fixed-range-volume-profile-drawing-tool/), [anchored ranges](https://www.tradingview.com/support/solutions/43000707989-anchored-volume-profile-drawing-tool/) and [time price opportunity](https://www.tradingview.com/support/solutions/43000713306-time-price-opportunity-tpo-indicator/). Alt/Option+B opens the price profile. Use the current interval and the currently available bars, including the forming bar. This keeps the chart on one source with no additional requests. Estimate volume by distributing it evenly between each low and high, weighted by overlap with equal price bins. A flat candle contributes to one bin. Split by candle direction with ties on the rising side. For time profiles, count each bar once per visited bin. Bitget forex and the Dow index use the latter mode. Missing or zero total volume yields a message. A reference price invalidates the selected range for both modes.

Use the busiest bin's midpoint as POC. Break ties by proximity to the middle of the range and then by higher price. Start the value area there and expand toward the heavier adjacent bin, preferring the closer one and then the higher one on a tie. Keep whole bins. Volume stops before overshooting the target and TPO stops upon reaching or exceeding it. Always include the POC. Display the actual fraction. Use the outermost edges for VAH and VAL.

Default to visible bars. Fixed ranges use inclusive UTC opening timestamps and anchored ranges end at the latest revealed bar. Preserve timestamps across prepends. If an endpoint disappears, suppress results until the bar returns or the user reselects. Reset on market or interval change. Replay owns its own temporary endpoints. The chart copies numeric bins with UTC bounds and unit labels only on user request.

Alt/Option+K shows the current open, prior high, low and close, and [traditional or Fibonacci pivot levels](https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/) through R3 and S3. Group by UTC open time ending at the rightmost visible bar. Weeks start Monday. Skip empty periods and suppress an unconfirmed opening or partial prior period at the start of history. Automatic periods are daily up to 15 minutes, weekly for other intraday charts and monthly for daily charts. Weekly charts always use weeks to avoid splitting a weekly bar across months. Compute from observed trading bars, independent of the chart clock. Pointing at a bar changes only the comparison close.

The two panels share the existing right rail. Only an open or pinned panel draws its overlay. Persist validated appearance, method and pin settings locally under `crypto-top.chart-profile.v1` and `crypto-top.chart-levels.v1`. Keep price ranges, zoom, watchlist health, credentials, drawing sync and WebView permissions independent of these controls.

## Candle patterns and single-bar analysis (2026-12-30)

Adapt [TradingView's automatic candlestick pattern detection](https://www.tradingview.com/support/solutions/43000584462-automatic-candlestick-pattern-detection/) to a local filter panel for one chart. Alt/Option+J toggles it. Show the exact local rules inline. A match describes observed OHLC or volume. It makes no forecast. Match either direction of body engulfment with at least one strictly extended edge, strict inside or outside ranges, doji bodies up to 10% of a nonzero range, and non-doji shadows at least twice the body with the opposite shadow at most half the body.

Use only closed trading bars and the prefix already revealed during replay. Never cross a prelisting reference boundary. Compare a close strictly against the highs and lows of the preceding 10, 20 or 50 observed bars. Volume requires a complete preceding window with positive mean and a reported current quantity at least 1.5, 2 or 3 times that mean. Defaults are 20 and 2. A bar can match any enabled condition. Optional volume confirmation requires both an enabled price condition and elevated volume. Disable volume conditions for Bitget forex. Missing quantities cannot confirm a match.

The visible range limits which matches appear. Prior context may come from earlier loaded bars. Keep a single entry per matching time and use that time to locate or replay after a prepend. Draw only visible marks, reducing labels and then dots as space runs out. The panel keeps the complete result in pages of 20, newest first. User-initiated copying includes all matched pages in chronological order with UTC opening times and matched conditions. Persist only the panel filters, scope and marker preference in `crypto-top.chart-patterns.v1`. Closing the panel releases its index unless marks are pinned.

The data window shows the inspected bar's original OHLC geometry independently of chart style. Show each component relative to the high-low range and the close's position within it. Omit ratios for zero range. Compare the open to the preceding close only within the same series type. With no comparable predecessor, use high minus low for true range.

## Chart watchlist, replay steps and study management (2026-12-30)

Adapt [symbol search](https://www.tradingview.com/support/solutions/43000746682-symbol-search-find-any-symbol-on-tradingview/) and [watchlist shortcuts](https://www.tradingview.com/charting-library-docs/latest/configuration/Shortcuts/) to the user's existing watchlist. Ctrl/Command+K opens search. Space and Shift+Space cycle through chartable listings in monitor order when the live canvas has focus and no drawing interaction is active. Include folded sections. Preserve exact exchange, contract, asset class and quote currency. Search can show an unavailable row with its reason. Cycling skips it. Keep recently visited keys in chart memory only.

Read the current source for each automatic row from the monitor on demand. Use short-lived same-origin storage messages with a request ID, validate selections at both ends and send no prices. Require a fresh matching venue and instrument on confirmation. If the monitor does not answer, allow only explicitly pinned, mapped listings from the saved watchlist. The chart never selects a substitute venue. Chart-local switches and explicit monitor clicks share the [remembered interval](#remember-the-chart-interval-2027-01-01). Focus, visibility and connectivity refreshes must preserve a local switch if the native selection is unchanged.

Offer the earliest loaded closed bar and a [random replay start](https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/) with at least one closed bar left to reveal. Remember the original start for a one-click return. Manual steps cover 1, 5, 10, 50 or 100 actual bars or the first observed bar of the adjacent day, Monday-based week or month in the display zone. Skip empty periods, respect daylight saving changes and clamp to the snapshot. Keep the play timer independent of manual step size.

Provide [indicator ordering in the object tree](https://www.tradingview.com/support/solutions/43000474299-how-can-i-change-the-visual-order-layer-of-indicators-drawings-candles/). Moving a study keeps its identity and pane size. A duplicate gets an independent ID, parameters and colors directly below its source. Viewing one study alone temporarily restricts the displayed series without changing stored visibility or template contents. The chart and tree both offer restoration.

## Chart replay and history navigation (2026-12-29)

Use [TradingView Bar Replay](https://www.tradingview.com/support/solutions/43000474024-how-do-i-turn-bar-replay-on/) as the interaction reference. Start from a selected closed candle or the start of the most recent 100 loaded closed candles. Freeze the available history at entry. Preserve gaps and expose only the revealed bars to the renderer and indicator calculations. Price, title and data window follow the replay close. Suppress the live feed badge and countdown. Retain the live session and its own viewport for immediate return. Pause playback on focus loss, end it on market or interval change and keep progress local to the open chart. The timer advances one real bar per tick. Zoom remains instantaneous.

For [date navigation](https://www.tradingview.com/support/solutions/43000482911-how-to-go-to-the-specific-date-on-the-chart/), use the selected chart time zone. Reject missing local times and let the user choose the offset for a repeated minute. Seek the containing candle or nearest actual open in a gap, using the earlier one for a tie. Older targets use the normal history cursor, cache, pacing and cooldown. Manual navigation supersedes a pending jump. [Keyboard interval entry](https://www.tradingview.com/support/solutions/43000762824-how-to-change-the-time-frame-quickly/) resolves equivalent durations against the current source. Keep the single zero reset shortcut.

Use the [drawing visibility shortcut](https://www.tradingview.com/charting-library-docs/latest/configuration/Shortcuts/) and a left rail button to toggle the whole drawing layer for this session. Hidden drawings retain their geometry, locks and object tree entries. Selecting a drawing or starting a drawing tool reveals the layer. On replay entry hide drawings to avoid disclosing later annotations. Restore prior visibility on exit. Edits made after explicitly revealing drawings still use the normal drawing store.

## Anchored analysis and chart inspection (2026-12-29)

Use the main plot menu to pick one comparison close and one [anchored VWAP](https://www.tradingview.com/support/solutions/43000669764-anchored-vwap-drawing-tool/). Keep their exact candle open times in memory until the market or interval changes. A second pick replaces the respective start. Each legend has its own remove button. Use separate replay anchors and limit values to the revealed bars. A missing start stays hidden. On exit restore the live choices. Keep these temporary studies out of drawing sync and saved indicator templates.

Compare the inspected close, or the latest close when idle, to the selected candle's close. Allow a forming anchor to update until it closes. Never compare pre-listing references with traded bars. Preserve small percentage movements in the chart legend and data window without changing the watchlist calculation.

For [VWAP](https://www.tradingview.com/support/solutions/43000502018-volume-weighted-average-price-vwap/), accumulate the typical price (high, low and close averaged equally) weighted by reported volume starting with the selected bar. Start plotting only once total volume is positive. Zero carries no additional weight. Unknown quantity on an observed candle invalidates the remaining cumulative series until repaired. Include the curve in automatic price scaling. Bitget and reference-only bars have no volume action. Use existing source units and refreshes.

The collapsed visible range section uses the same bounds as the footer and copied table, including clipped edge candles. Compare the first open to the last close, count each candle by its own open and close and sum volume only when complete. If the range spans a listing, report the number of excluded reference bars. Label entirely reference-based results. Keep inspection updates independent of the range calculation.

Adapt [session breaks](https://www.tradingview.com/support/solutions/43000762935-i-cannot-remove-blue-vertical-lines-on-my-chart/) as optional calendar separators in the selected display zone. Mark days on intraday intervals, months on daily charts and years on weekly charts. Mark only transitions between observed candles. Store the switch locally and leave it off initially. Provide a searchable keyboard and gesture guide in settings and on the question mark key. Keep slash for indicators.

## Chart views and relative scales (2026-12-29)

Use the [Supercharts display settings](https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/) as the reference for percentage, indexed and watermark controls. Keep linear prices as the default. Percentage and indexed scales map the close of the first visible candle center to 0% and 100 respectively. Show the base price in the legend and recalculate it after a viewport or replay change. Use enough decimal places to separate adjacent forex ticks. Logarithmic, percentage and indexed modes are mutually exclusive. Preserve original prices for OHLC, drawing anchors and clipboard actions. The monitor keeps its UTC calendar-day change.

Keep the symbol and interval watermark and the visible average close line off by default. Average the closes of visible candle centers equally, including a forming candle. Exclude pre-listing references when any contract candles are visible. In an entirely reference window, label the reference mean explicitly. Store the display choices locally.

Extend the five existing styles with [high-low](https://www.tradingview.com/support/solutions/43000677196-understanding-high-low-charts/), [line with markers](https://www.tradingview.com/support/solutions/43000745273-what-are-line-with-markers-charts/) and [step line](https://www.tradingview.com/support/solutions/43000745272-how-to-use-step-line-charts/). Draw high-low bars from the actual wick range and label values when space permits. The two line variants use observed closes. Suppress dots when their centers would be less than four CSS pixels apart.

Adapt [timeframe favorites](https://www.tradingview.com/support/solutions/43000662392-how-to-favorite-indicators-financials-drawing-tools-and-timeframes/) to the five existing toolbar slots. Keep up to five starred periods in duration order and save them per set of supported intervals. Preserve access to the current period and the full supported menu even with no stars. Bitget forex starts with all five of its periods.

Follow the [time scale](https://www.tradingview.com/charting-library-docs/latest/ui_elements/Time-Scale/) and [chart shortcuts](https://www.tradingview.com/charting-library-docs/latest/configuration/Shortcuts/) for navigation. Drag the time axis left to zoom in and right to zoom out. Double-click to reset. Shift-wheel and horizontal trackpad movement pan at the current scale. Alt+P toggles percentage. Preserve immediate zoom and the minimum spacing in live charts and replay.

## Chart templates, inspection and display (2026-12-29)

Follow the [TradingView indicator template workflow](https://www.tradingview.com/support/solutions/43000543048-what-are-indicator-templates/). Presets and named local templates replace the indicator list, including the order, inputs, colors, widths and visibility of independent copies. Leave the symbol, interval, style, drawings and favorite indicators alone. Keep one session-local previous combination including pane sizes. Clear and apply are reversible through the same control. Require confirmation for deleting or overwriting a named combination. Reject a damaged template as a unit so applying it never silently drops a missing study.

The [object tree](https://www.tradingview.com/support/solutions/43000484389-how-to-restore-hidden-drawings-indicators-charts/) manages indicators via the same controls as their legends. The data window displays all active study lines at the inspected bar, the candle's reported volume with the existing venue unit and its high minus low in price and as a percentage of the low. Collapse individual studies independently. Preserve market-specific drawing controls and the narrow-window overlay.

Retain standard candles as the initial style. [Hollow candles](https://www.tradingview.com/support/solutions/43000745270-hollow-candle-charts-explained/) compare the close with the preceding close for color and with their own open for fill. [OHLC bars](https://www.tradingview.com/support/solutions/43000672403-understanding-bar-charts/) place the open tick on the left and the close tick on the right. [Area charts](https://www.tradingview.com/support/solutions/43000745274-area-charts-explained/) shade beneath actual closes only. All [eight styles](#chart-views-and-relative-scales-2026-12-29) share source candles, prices, indicators, drawings, time slots and instantaneous zoom. Keep the style preference local.

Show the [bar countdown](https://www.tradingview.com/support/solutions/43000476233-the-countdown-is-not-displayed-on-the-chart/) by default for a live current bar. Use its observed open plus the chart interval. Prioritize stale and synchronization messages. After expiry wait for the next actual candle. Optional high/low labels follow the latest occurrences of visible real wick extremes, excluding projected time and indicator bounds. Keep them off initially to preserve space. Save both switches locally.

## Local chart indicators (2026-12-28)

The first library follows TradingView's [indicator search and favorites](https://www.tradingview.com/support/solutions/43000543626-tradingview-indicators-simple-steps-to-get-started/) and [input and style settings](https://www.tradingview.com/support/solutions/43000480333-how-to-adjust-the-indicator-settings/). Leave the chart clear until the user adds a study. Each addition gets its own settings. Share the saved setup and favorites across instruments and resolutions on this device. Keep drawing records separate. Support only the built-in formulas in this iteration, with no downloads, accounts, script execution or new market requests.

Use SMA, EMA and WMA (9) and [Bollinger Bands](https://www.tradingview.com/support/solutions/43000501840-bollinger-bands-bb/) (20, two population standard deviations) on the price plot. Give [RSI](https://www.tradingview.com/support/solutions/43000502338-relative-strength-index-rsi/) (14 with a 14-period SMA), [MACD](https://www.tradingview.com/support/solutions/43000502344-moving-average-convergence-divergence-macd-indicator/) (12, 26 and 9 with EMA smoothing), [Stochastic](https://www.tradingview.com/support/solutions/43000502332-stochastic-stoch/) (14, 3 and 3) and ATR (14) separate scales. Keep their time axis, panning, immediate zoom and crosshair synchronized. Reserve at least 40% of the available height for price. In a short window prioritize the most recently added panes and keep the rest accessible from the legend.

Compute from the selected market's entire loaded candle series, including its live bar. Future time slots have no samples. EMA starts with the first available source value. RSI and ATR use Wilder smoothing seeded by the first complete average. Missing values leave gaps. Loading earlier history can change recursive values, especially near the beginning of the previously loaded series.

### Vegas tunnels and additional built-ins (2026-12-28)

Use the [five-EMA Vegas variant](https://cryptopaul.net/vegas-tunnel/). The short tunnel connects EMA 144 and 169, the long tunnel EMA 576 and 676. Fill between each pair even when the averages change order. Start with close as the source. The EMA 12 filter is optional. Hiding this line excludes its values from autoscaling and the legend but retains its period and color. Keep each pair's lengths distinct so neither band collapses. Explain the effect of loading more history in the editor. Keep the existing bounded same-source prefetch policy.

Add three more overlays. [Donchian Channels](https://www.tradingview.com/support/solutions/43000502253-donchian-channels-dc/) use the current 20-bar high, low and their midpoint. [Keltner Channels](https://www.tradingview.com/support/solutions/43000502266-keltner-channels-kc/) use EMA 20 with bands two Wilder ATR(10) units away. [VWMA](https://www.tradingview.com/support/solutions/43000592293-volume-weighted-moving-average-vwma/) uses 20 bars. Require reported volume throughout the window and positive total volume.

New panes include [KDJ](https://support.futunn.com/topic149) (9, 3, 3 with neutral K and D seeds of 50), [Stoch RSI](https://www.tradingview.com/support/solutions/43000502333-stochastic-rsi-stoch-rsi/) (14, 14, 3, 3 on a 0–100 scale), [CCI](https://www.tradingview.com/support/solutions/43000502001-commodity-channel-index-cci/) (20 with typical price and mean absolute deviation) and [OBV](https://www.tradingview.com/support/solutions/43000502593-on-balance-volume-obv/). Preserve KDJ excursions outside 0–100. OBV starts at zero and adds or subtracts each bar's volume according to the sign of its close change. A missing volume breaks the series. Restart at zero on the next valid bar. OBV's baseline can move when older candles are loaded.

### Trend and momentum studies (2026-12-29)

Expand the library to 20. [HMA](https://www.tradingview.com/support/solutions/43000589149-hull-moving-average/) starts at length 9. Smooth twice the half-length WMA minus the full-length WMA using a WMA with rounded square-root length. Round the half length down with a minimum of one. [DMI](https://www.tradingview.com/support/solutions/43000502250-directional-movement-dmi/) uses Wilder smoothing from the first adjacent pair with separate DI and ADX lengths of 14. Tied directional movements contribute zero. Show ADX, +DI and −DI with a 25 guide.

[Williams %R](https://www.tradingview.com/support/solutions/43000501985-williams-r-r/) defaults to a 14-bar range, with guides at −80 and −20. A flat range leaves a gap. [ROC](https://www.tradingview.com/support/solutions/43000502343-rate-of-change-roc/) compares to the value nine bars earlier and shows percentage changes around zero. All four use the existing local indicator and template machinery and work without volume.

## Chart title, future time and plot controls (2026-12-28)

The native chart title shows the selected ticker, the latest price at the instrument's quote precision, the product name when distinct, and the venue. Inspecting history leaves it on the latest price. Show the ticker and name while waiting for prices. Identify a close-only value, stale feed or synchronization state explicitly. Only the chart can set its own title through a bounded single-line command.

First opening and resetting fit the newest 120 available bars plus 15 future intervals. For shorter histories and date presets, reserve one future interval per eight real bars with a minimum of one. End restores the latest alignment at the current scale. Follow new bars at that alignment and preserve deliberate pans. Extend ticks, vertical grids, the crosshair and drawing times by the selected interval from the last observed open. Leave the area before the first candle undated. These times do not establish future trading sessions or generate OHLCV data.

Remove the floating group of zoom, pan and reset buttons from the plot. Keep the footer range presets and edge jumps, keyboard navigation, drag, wheel and trackpad input. Text notes use a half-transparent background while editing, selected or saved in both themes. Keep glyphs and selection strokes opaque.

## Instant chart zoom

The user requires the original immediate zoom behavior permanently, including when other chart interactions follow TradingView. Every wheel or trackpad event and keyboard step applies the requested scale directly within the available data and viewport limits. Reversing direction responds immediately from the visible scale. Never add smooth scrolling, animated interpolation, easing, momentum or an optional smooth zoom mode.

The renderer may combine repaints on the next animation frame. With unchanged data and no further input, the viewport must remain at the resulting scale. When older candles arrive, apply the newly available range directly. Keep history request pacing independent of zoom response.

## Decision: Load older history on demand

Accepted on 2026-09-07 and revised on 2026-09-08. On 2026-12-26 the user requested removal of the local 4,800-candle ceiling after it interrupted browsing the hourly chart. This applies to every interval and supported exchange. Keep all returned history for the active series, including during live rollovers. Continue only toward the requested view or its preload buffer, subject to the selected source's available history.

**Context:** The initial chart decision capped total history at 240 candles and opened/reset to the entire loaded series. That made initial zoom-out unavailable and prevented users from revealing older candles. A fixed 12px body-width cap also made zoom-in widen gaps after candle bodies stopped growing. The user explicitly requested initial zoom-out, more historical candles when zooming out, and larger candle detail when zooming in, with TradingView as an interaction reference. This request supersedes the earlier total-240 and full-series-reset restrictions.

**Decision:** Start with up to the newest 120 available candles on first use or explicit reset, retaining the 12-candle zoom-in minimum. Derive horizontal spacing from plot width divided by visible candle count and body width from 72% of that spacing, without the old fixed pixel cap. Wheel zoom retains its pointer anchor. Keyboard zoom keeps the current latest alignment or uses the center of the inspected range. Allow requested zoom/pan ranges to extend before loaded data and fetch older history from the same frozen product/source/interval. Older pages use the venue-specific sizes in `MARKET_DATA.md` and each demand-driven batch performs at most four serial page reads. Fully productive batches may continue under the revised pacing decision below. Coinbase and Gate scan bounded windows with range-start cursors. Sparse or empty bounded windows alone cannot establish origin. Bybit, OKX and Bitget use end-only queries across gaps and the oldest returned candle as the exclusive cursor. A valid empty response to an end-only older-history query establishes the available history boundary. Provider details are authoritative in `MARKET_DATA.md`. Sparse unfinished batches and failures retain the chart with a continue/retry action.

**Reason:** The visible time range must grow when zooming out. Smaller bar spacing fits more data into the same canvas, consistent with the [TradingView time-scale documentation](https://www.tradingview.com/charting-library-docs/latest/ui_elements/Time-Scale/). Serial pagination limits the request rate. Memory usage grows with the amount of requested history.

**Rejected alternatives:** Restoring initial full-series zoom limits; expanding gaps while candle bodies stop growing; silently changing interval or exchange to simulate more history; treating one empty bounded window as complete history without provider proof; background prefetch of all available history; unbounded automatic page loops; or adding TradingView as a runtime dependency.

**Implications:** `chart-navigation.ts` owns loaded data and pending viewport intent separately. Prepending candles shifts the viewport and active drag origin together. Reversing to zoom-in uses the visible range immediately, even if older pages are pending. Reset, double-clicking the time axis and `0` return to the newest 120 candles; `End` returns to the newest edge at the visible scale. Late pages may enter the cache but cannot restore superseded navigation intent. Product/interval changes and window hiding cancel and invalidate obsolete work. Keep navigation, page boundaries, sparse history, retry, geometry, and race-condition regressions synchronized. This change does not alter the native window contract, product/source policy, CSP, capabilities, or `PriceFeed` behavior.

## Chart stability and local history reuse (2026-12-26)

A pending zoom stores a target count, a position in the loaded series and its relative location on screen. When the pointer moves, take its new position from the visible viewport. Projecting through an unrendered future range could push all but one candle off screen. Preserve deliberate pan margins and immediate reversal.

### Rust and SQLite history management (2026-12-27)

The user's first migration phase moves closed history to SQLite, compiled into the Rust app with rusqlite's bundled feature. The file is `candle-history.sqlite3` in the application local data directory. A single connection on blocking worker tasks indexes individual candles by series and open time. Verified ranges track exchange coverage separately. This avoids duplicating bars on shifted page boundaries and keeps an unfetched gap distinct from a market closure.

The chart alone can read bounded binary pages, save an exchange range, get migration progress and import one batch. The database path and all queries are native constants. The existing chart still controls viewport interaction, same-source requests, fresh snapshots, live updates and exchange evidence for historical completion. A storage failure can never establish the start of history.

On startup, the chart reads its own IndexedDB v1 store in compound-key order, four ranges per transaction. SQLite commits each validated batch and its cursor together. A restart resumes from the last commit. Read through to the old store during migration, leave it intact for rollback and stop consulting it after completion. Keep the history cache separate from drawings and sync.

Older pages retain provider-specific sizes and serial fetching. Keep the user's no-expiry, no-count-limit policy. Corrections to old candles may stay out of view until the data is fetched again.

On Windows, the interface and the legacy importer still use WebView2. The user chose standard-only delivery on 2026-12-27. The small NSIS package provisions WebView2 automatically on machines missing it. No separate database software is required. The prior offline bundle configuration is retained for compatibility and skipped for deliveries.

## Decision: Allow bounded zoom-out space after all history fits

**Status** Accepted on 2026-09-10. The minimum bar spacing added on 2026-12-29 also limits this reserve.

**Context:** The previous count clamp and minus-button condition stopped zoom-out when all retained candles filled the plot. The user requested further compression and blank space after reaching that view.

**Decision** Separate viewport slots from actual cached candles. Once older loading is unavailable (confirmed completion or a query boundary), allow up to `2 × retained candle count` slots within the plot's capacity, so a short series can occupy half the plot. This local, bounded reserve applies even to one-candle or sparse history. Preserve the latest-120 reset, `min(12, total)` zoom-in floor, proportional 72% bodies, pointer/latest/center anchors, and one-complete-candle pan edges. The controls and navigation use the same visual limit.

**Loading:** While older history remains queryable, keep progressive pending zoom and the four-page batches, prefetch and cooldowns governed by the revised pacing decision below. An empty or partial page that confirms completion or reaches the query boundary resolves the pending range up to the new visual limit around its original anchor. An ordinary empty bounded window does not terminate pending history. Reverse zoom, pan and reset still supersede pending intent. The reserve never creates synthetic candles or establishes the history origin by itself.

**Reference:** TradingView's [horizontal-scale options](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/HorzScaleOptions) separate bar spacing and scrollable edges. The factor of two is this application's bounded interpretation of the requested extra space, not a claim about TradingView's exact default zoom limit. No runtime chart dependency is introduced.

### Minimum bar spacing (2026-12-29)

The user requested a limit on how far the chart can zoom out, including while older pages are still available. Use the measured plot width after reserving the price axis. Following [TradingView's time scale](https://www.tradingview.com/charting-library-docs/latest/ui_elements/Time-Scale/), constrain spacing across intervals. We chose the [Lightweight Charts default](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/HorzScaleOptions#minbarspacing) of 0.5 CSS pixels between candle centers. Count blank slots in the same budget. This lets a short history fit in full while long intraday series remain navigable by panning or jumping to a date.

Apply the same cap to live and replay views, pending zoom targets and date presets. When the plot narrows, preserve the pending pointer anchor, latest alignment or inspected center as appropriate. Widening permits further zoom-out on the next input. Keep zoom instantaneous and preserve the full history cache, origin detection and ordinary prefetch.

## Decision: Crosshair inspection and a paced history buffer

**Status:** Accepted; explicit user request on 2026-09-08, with history pacing revised on 2026-09-10

**Decision:** Use a crosshair cursor during hover and drag, a vertical dashed guide snapped to a visible real candle center, and a horizontal dashed guide at the pointer's price. Show the candle’s open time in the selected chart time zone on the time axis and the pointer price on the price axis. Keep projection pure and share the renderer's viewport and padded price range. Draw guides on a separate transparent canvas, coalesced by animation frame, so ordinary pointer motion does not repaint candles. Axis markers are chart annotations, not HTML `title` tooltips; leave/hide/reload/cancel clears them.

After installing the current navigation instance, target two viewport widths of candles before the visible left edge (`ceil(viewport.count × 2)`, clamped to 480–1,920). Start prefetch after 250ms. Count network latency toward the 250ms spacing between speculative starts and skip the extra wait after a cache hit. Keep history requests serial. Explicit older-range demand reuses the same flight and has priority; each received page renders progressively and shifts candle indices plus any drag origin together without changing their anchors. Preserve the four-page demand batch. Four productive pages can continue automatically. A productive page fills its exchange-specific capacity or advances the cursor with validated cached candles. Count elapsed time toward the 500ms batch interval. Local-only batches yield with no network delay. Keep loading status while queued. Stop speculative scanning after an empty/nonadvancing page, an error, or four insufficient sparse pages; full productive pages do not consume that sparse budget, and a successful explicit demand page may resume prefetch. Sparse/empty/failed demand batches retain explicit continuation instead of automatic retry. HTTP 429/403 pause older requests in the current navigation instance for 60 seconds/10 minutes, respectively, without automatic retries. Reset, reverse navigation, End and cancellation revoke obsolete queued demand; product/interval reload and hiding cancel timers and requests.

**Reason:** Inspection needs precise time/price guides, and an advance buffer removes network waits from ordinary zoom/pan. On 2026-09-10 the user reported slow batches during zoom-out and requested smoother history browsing. The original fixed 480-candle buffer covered progressively less of a wide viewport, the one-second speculative delay slowed replenishment, and unconditional pauses after four successful pages interrupted valid large navigation requests. The revised buffer and paced productive continuation address those causes without overlapping older-history requests. Sparse scans and errors still require bounded recovery; prefetch still stops at the selected view's buffer rather than fetching all exchange history.

**Implications:** Keep `chart-crosshair.ts`, the overlay/UI, navigation scheduling tests, provider rate-limit references in `MARKET_DATA.md`, and lifecycle checks synchronized. Prefetch applies only to the selected product/source/interval; do not fan out across the watchlist or intervals. The cooldown is local to a navigation instance, not a global IP budget or a promise that another application cannot cause provider limits. No dependency, framework, CSP, capability, native command, or public market-feed contract changes.

## Decision: Allow blank pan margins and mark the loaded history start

**Status:** Accepted; explicit user clarification and implementation request on 2026-09-08

**Decision:** Allow horizontal panning beyond either data edge until one complete end-candle slot remains: for viewport capacity `count` and loaded series length `total`, clamp its start to `[1 - count, total - 1]`. Retain count and proportional bar spacing while dragging; the first candle can reach the right and the latest can reach the left without losing all data offscreen. `Home` still opens the earliest loaded range at start zero; `End` restores the usual latest range, and reset still shows the latest 120. Keep larger pending zoom intent separate from the renderable pan viewport, preserving its anchor as pages arrive and letting drag/reset/reverse zoom replace obsolete intent.

The initial implementation placed “已加载起点” at every visible cache-first candle. **This marker meaning was rejected by the user on 2026-09-09 and is superseded by the confirmed-origin decision below.** Two-sided pan and collision avoidance remain in effect. The right margin now shows the projected times defined below.

**Reason:** The user explicitly requested room on both sides while inspecting chart history. This matches the separation of bar spacing, offsets, and freely scrollable edges in [TradingView's horizontal-scale options](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/HorzScaleOptions). The local canvas and exact-source/capped history contract remain sufficient; no external chart library is needed.

**Implications:** Preserve bounded same-source pagination and prefetch. After a failed/nonadvancing demand page or an unfinished batch containing sparse/empty pages, continuing pointer movements must not restart requests automatically. The 2026-09-10 pacing revision allows only fully productive four-page batches to continue automatically. Explicit “继续加载” can retry paused demand subject to the existing provider cooldown; returning to a loaded range or resetting permits a later new demand. Tests cover both one-candle edges, sparse/no-more-history/cache-limit states, pending zoom and prepend anchors, held-pointer retry suppression, and time-axis/crosshair behavior in blank space. This supersedes the earlier pan constraint that the full viewport had to remain within loaded candles; it does not change native permissions or market semantics.

## Decision: Confirm the actual history origin before marking it

**Status:** Accepted; explicit correction requested on 2026-09-09

**Decision:** Show “历史起点” only when the current source's earliest queryable candle has been established and retained. A loaded page edge, short or empty bounded window or error cannot prove origin. `CandleHistoryPage.historyComplete` conveys provider-level completion. Navigation preserves the earliest candle when live updates arrive. Confirmed completion stops both demand and prefetch and removes “继续加载”. Unknown completion uses “尚未确认历史起点，可继续查询”. Preserve two-sided blank pan at all boundaries.

For Coinbase, lazily verify exact-product trade ID 1 with `after=2&limit=1` and verify `after=1&limit=1` is empty; use that time's interval bucket as a conservative scan lower bound. For Gate, use the exact contract's validated `create_time` bucket. Metadata never creates candles or overrides earlier observed data. For Bybit, query `end` without `start`, keep the actual oldest returned timestamp as the exclusive cursor, and declare completion only on a valid empty list covering all earlier times. These routes are supported by [Coinbase trade pagination](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-trades), [Coinbase cursor direction](https://docs.cdp.coinbase.com/exchange/rest-api/pagination), [Bybit Kline parameters](https://bybit-exchange.github.io/docs/v5/market/kline), and [Gate contract metadata](https://www.gate.com/docs/developers/apiv4/en/#get-a-single-contract). The lower-bound interpretation is local engineering logic checked against actual provider responses, not an additional provider guarantee of complete archived data.

**Constraints:** Origin metadata is requested serially only on the first empty Coinbase/Gate page, cached within the frozen selection/interval, and failed probes remain unknown without automatic retries. The 2026-09-10 history-loading change supersedes probing on a nonempty short page: usable candles are delivered immediately, and the later empty scan can still establish the same conservative origin. Metadata 429/403 preserve existing candles and impose the existing 60-second/10-minute cooldown once. The actual chart loader rejects partially malformed candle pages so discarded rows cannot later masquerade as the first candle; the older array-returning helper retains its compatibility behavior. No provider, symbol guess, key, CSP origin, or native permission is added.

**Rejected alternatives:** A flag at each cache edge; treating any empty window or cache cap as listing inception; unlimited empty-window scanning as the only end detector; Coinbase `before=0` (observed to return latest trades); Bybit `launchTime` as the cutoff (could exclude prelisting data); or inventing OHLC data from metadata. If origin evidence is unavailable, keep it unconfirmed rather than declaring success.

The date and price axes use readable 12px type. The December 2026 canvas revision uses regular weight for ordinary labels and semibold for major time marks. Axis bounds account for measured text widths. Over data, time marks use real candle open times.

## Decision: Show a live same-source current-price guide

**Status:** Accepted; explicit user request on 2026-09-09

Display a horizontal current-price guide with a matching colored right-axis label. Its value follows the synchronized last-candle close, with green/red relative to that candle's open. The December 2026 canvas revision renders the guide as a single-device-pixel dotted line. A retained stale quote uses gray and “报价滞后”. Hide the guide when a quote is unavailable. Keep crosshair inspection labels above the current-price layer. [TradingView series options](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/SeriesOptionsCommon)

A visible chart tracks only its selected exchange and product. Coinbase, Bybit, Gate and OKX use the existing resilient WebSocket with same-source REST fallback on cold start or failure and a 12-second freshness limit. A Bitget chart polls the selected symbol over HTTPS and applies the [Bitget forex quote limits](#bitget-forex-quote-freshness-2026-12-29). Space serial requests at least five seconds apart and keep the eight-second timeout and 429/403 cooldowns. For delayed DJIA and DIA use [Eastmoney's quote and session rules](MARKET_DATA.md#eastmoney-dow-index-and-dia). Interval changes retain the quote connection. Product/source changes and hiding stop and invalidate old work. Do not instantiate a second full `PriceFeed`, fan out across sources, reconnect the monitor feed, or fetch daily opens just to draw this guide.

**Original boundary, superseded by the synchronization correction below:** The first guide updated only its price overlay and left OHLC at the initial history snapshot. User testing found that this separates the line from the newest candle close. The prior tests verified line-to-axis alignment but missed line-to-candle equality. Exact-source selection, CSP, permissions and package versions remain unchanged.

## Decision: Synchronize the current candle and its price guide

**Status:** Accepted; explicit user correction on 2026-09-09

**Decision:** The guide's value always comes from the last loaded candle's close. For [delayed DJIA and DIA](MARKET_DATA.md#current-price-guide), use only the provider's candle snapshots. For other sources a fresh same-source/product quote may update close/high/low only in the already established matching time bucket, preserving its exchange-provided open. Candle geometry and guide render in the same animation frame. Reject stale quotes and event times older than the accepted snapshot or live watermark. Pointer-only crosshair movement still redraws just its overlay.

For these live sources, refresh actual recent OHLC from the existing source/interval on interval rollover, stale recovery and a 30-second reconciliation cadence. Requests remain serial, at least five seconds apart, with an eight-second timeout and HTTP 429/403 cooldowns of 60 seconds/10 minutes. Retain and replay bounded same-bucket quote extrema/last values from during the request so a late snapshot cannot overwrite a newer quote. This is bounded history reconciliation, not REST replacing the primary WebSocket quote stream. Coinbase's public [WebSocket candle channel](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-endpoints) supplies five-minute buckets, so it cannot alone cover the requested 1m interval. The existing REST intervals remain authoritative for opens and new buckets.

**Missing buckets:** Never create a candle from a ticker snapshot, repeat the previous close across a gap, or apply a new-minute quote to the preceding minute. Until the exchange supplies the new candle, keep the guide attached to the last actual close and show “同步 K 线…”. Failures retain the chart; stale quotes remain explicitly marked. Known existing buckets can be reconciled and actual later buckets appended, without changing the older-history cursor or confirmed origin. Latest-aligned views follow appended bars; historical views, active drags and blank margins preserve their time anchors. Appending new candles retains the original first candle and its confirmed origin flag.

**Lifecycle and validation:** Interval changes replace the candle synchronizer while keeping the same quote connection. Source/product changes, hide/close and failed initialization cancel both obsolete work and late callbacks. Test direct line-to-last-body/close equality, 1m rollover, request-time extrema replay, sparse gaps, stale/recovery, interval races, signed cache-trim offsets and concurrent older loads. No new provider, symbol, dependency or native permission is introduced.

## Chart drawings and local storage (2026-11-24)

The chart supports trend lines, horizontal and vertical lines, rectangles and Fibonacci retracements. The November 27 update adds horizontal rays, directional rays, extended lines, parallel channels and date/price ranges in a flyout from the drawing rail. A channel uses a third point to define its width. Range measurements use the two saved anchor prices and timestamps. Drawings belong to the exact product and displayed exchange. Their anchors record absolute opening timestamps and prices so they can be projected into another interval, zoom level or display time zone. [TradingView drawing tool reference](https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/) · [Parallel channels](https://www.tradingview.com/support/solutions/43000518117-parallel-channel-drawing-tool/) · [Date and price ranges](https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/)

For this single chart window, store small, versioned JSON records in the WebView’s localStorage. Commit completed changes when placing, editing or deleting a drawing. Drag previews stay in memory. This works offline with the existing app permissions. The data belongs to the local WebView profile and clearing that profile removes it.

In the blank area after the newest candle, the legend shows that candle’s OHLC. Drawing tools can place and move anchors into this area. Each successive column represents one selected chart interval after the last observed opening time. The time axis, crosshair and drawing annotations share these projected timestamps. Market data continues to come from observed candles.

When moving a drawing as a whole, shift its anchors by the same number of chart columns. The time axis gives adjacent observed candles one column each even across a market closure. Preserve finer-interval offsets within a candle and use the displayed interval to project beyond loaded history. The date-range tool still reports the actual elapsed time between the resulting UTC anchors. Moving the body of a horizontal line changes its price, while moving the body of a vertical line changes its time.

The chart keeps up to 50 completed edits for undo in memory. Undo and redo save the restored snapshot through the ordinary per-market drawing store, including its sync receipt when enabled. A fresh edit clears redo. Switching product or exchange, or receiving a different drawing snapshot through sync, clears both stacks so an old undo cannot overwrite another market or a newly received edit.

IndexedDB would support asynchronous writes and indexed retrieval for large drawing libraries. A native file format would suit explicit export, backup or transfer and would require a file workflow. Neither capability is required to restore a few shapes when reopening a chart on the same device. [Web Storage and IndexedDB trade-offs](https://developer.mozilla.org/en-US/docs/Web/API/Web_Storage_API)

### Plot actions and drawing shortcuts (2026-12-29)

For the requested TradingView-style expansion, prioritize workflows that reuse the exact chart data and drawing model. [Favorite tools](https://www.tradingview.com/support/solutions/43000662392-how-to-favorite-indicators-financials-drawing-tools-and-timeframes/) forward clicks to the original tool buttons. Persist their order, visibility and relative toolbar position on this device. Continuous drawing keeps the chosen tool after each completed object. Escape exits placement and preserves the preference. Each completed drawing still has its own undo step.

[Weak and strong magnet modes](https://www.tradingview.com/support/solutions/43000472715-drawing-points-don-t-snap-to-ohlc-values-correctly/) compare projected distances to the pointed candle's visible OHLC values. Use an 8 CSS pixel threshold for weak mode. Strong mode has no distance threshold. [Ctrl or Command](https://www.tradingview.com/support/solutions/43000722509-magnet-mode/) temporarily enables strong snapping or disables an active magnet during placement and endpoint edits. Shift angle constraints and closing a polyline take priority. Preserve freehand strokes, the future margin and whole-object movement. Starting a body drag with the same modifier [clones an unlocked drawing](https://www.tradingview.com/support/solutions/43000537251-how-to-clone-drawings/) on release. No new data format or sync capability is required.

Handle [Shift measurement](https://www.tradingview.com/support/solutions/43000537228-how-to-use-measure-tool-quickly/) after replay picking and drawing gestures, before panning. Support a drag or two clicks. Use the existing saved range calculation in a temporary overlay. Only this quick ruler adds inclusive cumulative volume, and only when every bar supplies it in the same known unit. Dismiss it on another press, Escape, a market or interval switch, replay restart or rewind. Keep it out of storage, undo and sync.

The main [plot menu](https://tradingview.com/charting-library-docs/latest/ui_elements/context-menu/) captures the pointed time and price at invocation. Re-resolve the open time when starting replay so prepended history cannot shift its start. Keep the price-axis menu and path completion gestures independent. Support [line and reset shortcuts](https://tradingview.com/charting-library-docs/latest/configuration/Shortcuts/) as direct actions at the pointer. Copy only on an explicit action. Preserve raw OHLC values, UTC timestamps, source identity, reference status and volume units in tab-separated rows. Use only the currently revealed replay prefix. No clipboard reads, native capabilities or extra network requests.

### Angle constraints, selection and text (2026-12-20)

While placing or adjusting trend lines, rays, extended lines and the baseline of parallel channels, Shift constrains the endpoint to 45° increments in the current projection. This follows [TradingView's Shift interaction](https://www.tradingview.com/support/solutions/43000537268-how-to-draw-lines-at-a-45-angle/). Keep the fixed price for horizontal lines and the fixed timestamp for vertical lines. Diagonals use chart column spacing and inverse linear or log price projection. Save only the resulting anchors. Later zoom and scale changes may change the apparent slope.

Paint the selected object last and hit-test it first. A blue halo along the stroke stays visible with the anchors outside the viewport. Click empty space or press Escape to dismiss the selection. Selection alone never writes drawing data.

Double-clicking the plot creates a time/price text annotation, and double-clicking a note edits it. The T tool offers a single-click alternative. Keep full viewport reset on the time axis and 0 key, and preserve Auto on the price axis. Enter, Save or leaving the editor commits nonempty text. Escape and empty submissions keep the previous drawing. Shift+Enter inserts a line break. Store the single start anchor and up to 500 Unicode code points of plain text. The frontend and Rust sync validator accept the same shape. When sync is enabled, note text travels with the other drawings. Upgrade all devices before syncing notes because earlier validators reject this drawing type.

**Text position (2026-12-26)**

The user chose to keep a note on the same market point. Placement takes the candle time from the crosshair and the price from the pointer. Across zoom levels and intervals, keep the first line’s origin at those coordinates. Interpolate between actual opening times so two notes from the same day keep distinct times on a daily chart. Retain the original price on both linear and log scales. Clip overflow at the plot boundary. Moving the entire label to keep it visible would detach the text from its point. The editor controls may shift to fit. Existing notes use the same stored anchor without migration.

### Fixed markers, shapes and three-point projections (2026-12-22)

The user requested a small first batch of additional tools modeled on TradingView. The left rail groups [drawing tools by purpose](https://www.tradingview.com/support/solutions/43000473103-i-can-t-find-drawing-tools-fib-retracement-trend-line-or-other/). Lines, Fibonacci tools and geometric shapes each remember their latest menu selection for this chart session. Keep independent access to text, range measurement and deletion.

- A [fixed cross line](https://www.tradingview.com/support/solutions/43000477747-crossline-drawing-tool/) marks one time and price. Click with the tool or press Alt+C over the plot. Live quotes and the confirmed history boundary have priority on crowded axes. Selecting a cross also shows its timestamp and price in the status line.
- An [arrow](https://www.tradingview.com/support/solutions/43000791736-arrow-marker-drawing-tool/) points toward its second anchor. Keep the head at that actual endpoint and support the same Shift constraint as trend lines. A [triangle](https://www.tradingview.com/support/solutions/43000516814-triangle-drawing-tool/) closes three distinct vertices with a translucent fill.
- The [classic pitchfork](https://www.tradingview.com/support/solutions/43000657911-auto-pitchfork/) uses three manually chosen points. Draw a ray from the first through the displayed midpoint of the second and third, and a parallel ray from each of those two points.
- The [trend-based Fibonacci extension](https://www.tradingview.com/support/solutions/43000518137-trend-based-fib-extension-drawing-tool/) projects the first price change from the third anchor toward the right edge. This batch uses 0%, 38.2%, 61.8%, 100%, 161.8%, 200% and 261.8%. Both linear and log views display the same underlying prices. Skip overlapping labels and keep the level lines.

Use the existing anchor fields and version 2 documents. The chart, the sync worker and the native validator must agree on each tool's anchor count. Update all devices before syncing a drawing type that earlier clients cannot read. Style dialogs, templates and automated alerts are outside this batch.

### Time projections and single-axis measurements (2026-12-27)

The user requested a few more drawing tools based on TradingView. Add four tools without increasing rail height. The ruler menu opens with the original combined measurement selected, and each group remembers the last tool chosen in this chart session.

- Follow [TradingView's range tools](https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/) for shaded two-point measurements. The price range reports signed price movement and percentage change. The date range measures actual elapsed time and reports the distance between observed bars when both endpoints are in loaded history. Never count projected candles as trades. Omit tick counts and volume totals because the supported markets do not consistently provide the necessary data.
- The [Fibonacci time zone](https://www.tradingview.com/support/solutions/43000518155-fib-time-zone-drawing-tool/) uses two anchors and projects the sequence from 0 through 144, with a single line at 1. [Trend-based Fibonacci time](https://www.tradingview.com/support/solutions/43000518136-trend-based-fib-time-drawing-tool/) takes a third anchor as its origin. Use fixed ratios 0, 0.382, 0.5, 0.618, 1, 1.618, 2 and 2.618. The signed first leg determines direction for either tool. These are chart annotations with no automatic trading signals.
- Project time in chart columns, preserving fractional positions between actual opening times across interval changes. The four new tools use this precision for their handles, strokes and hit tests. A compressed trading gap stays one column. Alternate shading between time levels and hide a crowded label while retaining its line. The first two anchors of time tools must have distinct times. The price range needs distinct prices and can be drawn on one candle.
- Reuse the existing drawing format, edit history and lock fields. All clients in a sync group need validators that understand the four new tool IDs before using these drawings together.

### Arrows and geometric shapes (2026-12-28)

Follow [TradingView's drawing menu](https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/) with three sections for brushes, arrows and shapes. Retain the rectangle as the initial button and move the existing thin arrow beside the new solid arrow and one-click up and down marks. For a rotated rectangle the third point sets half-width perpendicular to its axis. For an arc it sets the signed height from the chord. The [double curve](https://www.tradingview.com/support/solutions/43000791740-curve-and-double-curve-drawing-tools/) starts with two endpoints and generates a pair of editable Bézier controls. Store both controls with the drawing so zooming and reopening preserve edits.

The [path](https://www.tradingview.com/support/solutions/43000791739-path-drawing-tool/) ends in an arrow. A [polyline](https://www.tradingview.com/support/solutions/43000516986-polyline-drawing-tool/) closes when the user returns to its first point after at least three vertices. Backspace removes one pending vertex. Double-click, right-click, Enter or Escape finishes the vertices already placed if a segment exists. Each drawing is a single undoable edit. Retain the freehand storage bound of 512 additional points and finish at that limit. Upgrade every syncing device before using the new tools.

### OKX perpetual volume in underlying units (2026-12-28)

The user requested a single rule across all OKX USDT perpetuals after comparing historical BTC and ETH volumes. [Use the underlying asset quantity](MARKET_DATA.md#historical-candlestick-viewer) from `volCcy`, independent of historical contract sizes. Keep the exchange's weekly OHLC but derive every weekly amount from UTC daily data because some weekly totals disagree with their component days. Remove symbol-specific dates, multipliers and unit labels. Old cached contract counts cannot recover the underlying quantity reliably. Isolate their SQLite coverage, skip incompatible legacy imports and refill from OKX on demand. This preserves unrelated data and avoids a full-history download at startup.

### Freehand marks and curved shapes (2026-12-27)

The user requested another group of frequently used tools. Keep the rail at its current height and place these five in the shapes menu. Follow TradingView's [brush](https://www.tradingview.com/support/solutions/43000516987-brush-drawing-tool/) and [highlighter](https://www.tradingview.com/support/solutions/43000791735-highlighter-drawing-tool/) for press, drag and release. The two pens stay active until cancelled or switched. Each stroke is one undoable object. Paint the highlighter as one translucent path so successive segments have no seams.

The [circle](https://www.tradingview.com/support/solutions/43000662172-circle-drawing-tool/) uses a center and a point on its perimeter. The [ellipse](https://www.tradingview.com/support/solutions/43000516988-ellipse-drawing-tool/) uses two axis endpoints and a third point setting perpendicular width. A [curve](https://www.tradingview.com/support/solutions/43000791740-curve-and-double-curve-drawing-tools/) passes through an adjustable third point between its ends. Use the same sampled path for painting and selection. If a scale change aligns the three points, retain a selectable baseline.

Store exact UTC and price anchors for all five tools. Convert fractional chart columns back into time between adjacent observed opens or use the nominal interval beyond the data. Long strokes retain the first point and up to 512 samples, dropping the least pronounced bends while preserving the final point. This bounds work per stroke and keeps the existing document limits. Upgrade every syncing device before using the new tools.

### Locking chart drawings (2026-12-22)

The user requested drawing protection following TradingView. The [left rail's global lock](https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/) prevents accidental moves. Keep this switch in local preferences across symbols and restarts. It covers new drawings while active and leaves individual lock flags unchanged. Users can still place new shapes, select protected objects, pan across them and zoom immediately.

The selection action and each object-tree row can independently lock or unlock a drawing when global protection is off. Keep selection highlighting and omit editable handles for a locked object. Block dragging, moving endpoints and editing existing notes. Each individual lock change participates in drawing history. Store `locked: true` with the existing anchors and omit the optional boolean on unlock. Preserve the field through synchronization and deterministic tie handling. Upgrade other devices before syncing locked drawings.

All removal paths for a protected drawing require [explicit confirmation](https://www.tradingview.com/support/solutions/43000760814-how-to-set-removal-of-locked-drawings/). Focus Cancel first. A replacement snapshot, market change or dismissal invalidates the pending target. A confirmed removal can be undone with the original lock intact.

## Personal GitHub backup of chart drawings (2026-12-02)

Cloud sync is opt-in on each device. On activation the native adapter asks GitHub CLI for the current github.com identity, then creates or reopens that user's private `crypto-top-drawings` repository. A missing installation or login leaves sync disabled and settings shows the setup steps. The user can keep drawing offline. No application token, server, configured username or personal repository URL is required.

**Windows CLI discovery · 2026-12-16**  Prefer the standard GitHub CLI installation under Program Files. A custom location such as `D:\githubcli` can be writable by ordinary users. Treat local PATH entries as discovery inputs only. The elevated monitor stages the binary in its protected runtime, verifies Authenticode, the GitHub publisher and CLI metadata on the staged file, then launches the validated copy with a restricted search path. The CLI continues to handle the current user's saved login. The copy contains only the executable and is removed on uninstall.

The adapter verifies the repository owner, application marker, private visibility and pinned repository ID before transferring the fixed `drawings.json` file. Local chart edits remain available when syncing is disabled.

**Latest set of drawings per market · 2026-12-16**  On first enable, startup and reconnect, pull the cloud file before merging. A clean device only downloads. Each exchange and product has an independent list of drawings. The last completed edit replaces that whole list, including an empty list after deletion. The chart records the edit time in Unix milliseconds even offline. Uploads, downloads and retries preserve the recorded time. Users should keep device clocks synchronized. Within one device, each edit advances the previous timestamp by at least one millisecond. Equal positive timestamps across devices favor deletion, then use a stable order of the normalized drawings. GitHub history provides earlier revisions. Settings no longer offers alternate copies or a restore action.

The v2 document holds one `updatedAt` timestamp per market. Legacy data has time zero. Validate v1 on read and use only its primary markets. When both sides lack a timestamp, an old local edit can replace the cloud version if its saved baseline still matches the cloud. Otherwise the cloud version wins. The first actual upload writes v2 and drops legacy alternate copies. Older installations require an upgrade to read v2. Keep the repository marker unchanged so existing private repositories remain discoverable.

## Chart display time zone (2026-11-23)

The chart opens in fixed UTC+8 on first use. Its bottom-right clock shows the current time through seconds. Clicking the clock selects a display time zone for all products and intervals and saves that choice locally. The time axis, inspection labels, history origin and accessible range description use the selected zone at each candle’s actual opening instant. Regional zones follow their historical daylight-saving rules. The interaction follows [TradingView’s chart time zone selector](https://www.tradingview.com/charting-library-docs/latest/ui_elements/timezones/).

Time zone selection redraws the current view. History cursors, candles and live subscriptions continue using exchange timestamps. A UTC daily candle that opens at 00:00 appears at 08:00 in UTC+8. The monitor continues to calculate change from the exchange’s UTC day open.

## Right-hand price scale (2026-12-04)

Dragging the price scale upward stretches the candles around the vertical midpoint. Dragging downward compresses them. Manual mode holds the chosen range through horizontal navigation and enables vertical panning on the plot. Double-clicking the scale or enabling **A** fits the visible candles and preserves the time viewport. New selections and intervals start with Auto enabled. [TradingView Autoscale](https://www.tradingview.com/support/solutions/43000762826-how-to-enable-autoscale/) · [TradingView price-axis drag implementation](https://github.com/tradingview/lightweight-charts/blob/master/src/model/price-scale.ts#L633-L674)

The **L** button, the price-axis menu and `Alt+L` (`Option+L` on macOS) switch between regular and logarithmic scales. The app remembers the scale type on the device. Equal price ratios span equal distances on a logarithmic axis. Drawings continue to store actual quote prices and UTC times on either scale. [TradingView scale settings](https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/) · [TradingView keyboard shortcuts](https://www.tradingview.com/charting-library-docs/latest/configuration/Shortcuts/)

## Decision: Match TradingView's chart layout within the local feature set

**Status:** Accepted 2026-09-11. Dark colors revised 2027-01-01 at the user’s request.

The chart follows the TradingView Supercharts desktop layout. The top bar groups instrument details, exchange-supported intervals, chart style, indicators, templates, drawing undo and redo, and display settings. A split button on the left rail recalls the last line tool, alongside Fibonacci, rectangle, range measurement and deletion. The right rail opens one panel at a time. The data window follows the crosshair. The object tree manages indicator instances and drawings for the current instrument and exchange. Narrow windows move the panel buttons to the top right and overlay the open panel to preserve the plotting area. The system title bar owns the window controls. [TradingView Supercharts layout](https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/)

The status line combines the local icon, product and quote currency, interval, exchange, OHLC, and the absolute and percentage change from the preceding close. The volume readout and bars use the venue's reported quantities. The footer separates date-range shortcuts from candle intervals. Each shortcut picks a supported resolution and fits the latest available calendar span as older pages arrive. The clock uses the user's selected display timezone. The footer keeps both edge jumps available. Zoom and pan remain immediate.

The user's January 1, 2027 hourly chart shows continuous one-pixel lines, about 84 pixels between price levels and 81–82 pixels between daily marks. The former dotted pattern left most pixels empty and made the grid too faint. Default to solid grid lines on the dark chart and indicator panes. Use the same main price levels in both themes to keep labels in place during a theme switch. Aim for ten intervals, with a 30–80 CSS pixel spacing target before rounding. Keep time marks tied to local calendar boundaries and candle spacing. Recalculate both axes immediately on each zoom. Keep the two grid directions independently configurable and measure price labels when allocating axis width. [Supercharts canvas and scale settings](https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/) · [TradingView Lightweight Charts price-scale options](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/PriceScaleOptions#tickmarkdensity)

The same TradingView screenshot sets the dark chart colors. Empty plot areas and both axes sampled at `#0f0f0f`, unobstructed grid lines at `#1c1c1c`, intersections at `#282828` and the toolbars and sidebar at `#000000`. Draw each grid direction separately using translucent white (`#ffffff0e` at normal strength) on the default charcoal paper. The indicator panes and loading surface share the plot color. Legend backing uses it at half opacity. Key levels and replay positions use the active canvas palette. Dark rectangle and Fibonacci time strokes use `#a02bb4` to maintain at least 3:1 contrast.

Older dark settings saved the dotted style on every Apply, including changes to unrelated controls. Treat that active style as solid on upgrade. Keep named templates, explicitly dashed grids, grid strength, the light theme's dotted default and the compact monitor intact. Applying an appearance records the current grid default so later manual choices survive restarts. The crosshair stays dashed and the latest price line stays dotted by default.

Gutters are `#222222`, selected tools use `#303030`, axis text is `#b8b8b8` and the instrument and OHLC labels use `#dbdbdb`. The crosshair is `#9c9c9c` with white text on `#303030` tags. Candles, quote guides, price tags and directional values use `#089981` and `#f23645`. Volume uses `#26a69a` and `#ef5350` with half opacity on the bars. The close line runs from `#d500f9` at the plot top to `#00bce5` at the bottom. Its values and price marker follow that gradient.

Use the [official Advanced Charts demo](https://charting-library.tradingview.com/?theme=dark) for drawing colors where Supercharts requires sign-in. Keep small Fibonacci labels at 4.5:1 contrast, using neutral gray for the darkest blue and purple strokes. Preserve the local drawing geometry, compact layout, 16px instrument name and 13px OHLC values. The sun or moon button beside the settings gear switches between this default and the existing light palette. The preference stays local and independent of the monitor.

Changing theme repaints the candle, live price, drawing and crosshair layers without reloading data or changing the viewport. The automatic price range leaves room for the legend and the volume bars when present. Preserve manually chosen bounds and the original UTC and price anchors of drawings.

**Reason:** The user wants a close visual resemblance to TradingView. Its compact toolbar, side rail and in-chart data hierarchy suit this chart while preserving the monitor's small static application and the existing background history loading and [instant zoom](#instant-chart-zoom).

**Rejected alternatives:** Decorative drawing/indicator/trading buttons without implemented behavior; embedding TradingView branding or a remote chart; adding a chart library, CDN, framework or bundler; changing the exact-source contract; widening CSP/native permissions; or fabricating candles to fill the chart.

**Implications:** Keep `chart.html`, `chart.css`, `chart.ts` and `chart-price-axis.ts` synchronized with the OHLC, controls, label-bounds and numeric regressions. Preserve bounded history, pending zoom anchors, current-price synchronization and native window behavior. Validate through non-disruptive automated checks and provide a local Windows installer for user-performed visual acceptance; do not drive desktop windows or launch the installer. Source delivery and release authorization are recorded separately in `CURRENT_STATE.md`.

## Decision: Limit hover text to chart drawing tools and the closed US lamp

Updated on 2027-01-01. The user requested a brief reason on the closed [US stock session lamp](#us-stock-session-lamp-2027-01-01) in addition to explanations on the chart's left tool rail.

Show a single custom Chinese hint for a rail button or drawing menu choice after a 350 ms pointer pause or immediately on keyboard focus. Explain the action and include relevant keys. Each group follows its latest tool. Dismiss on leave, blur, scroll, activation or Escape. Do not show hints for touch input.

Keep all other areas free of hover text, including truncated watchlist content and tray items. Do not use HTML `title`, dynamic `.title` or a tray tooltip. Retain accessible names through `aria-label`. The UI tests guard this boundary.

## Decision: Use the fixed ES2025 baseline and require macOS 12

**Status:** Accepted; explicit user requirement

**Context:** The former bundle floor was macOS 10.15 with an `ES2019` TypeScript target. The user explicitly ended 10.15 support and requested the newest project language baseline. The pinned TypeScript 6.0.3 toolchain exposes `ES2025` as its newest concrete target and also exposes the floating `ESNext` alias.

**Decision:** Set the shared TypeScript `target` and ECMAScript library to `ES2025`, keep the existing browser-native `module: ES2022` contract, and set Tauri `bundle.macOS.minimumSystemVersion` to `12.0`. Use the newest fixed standard implemented by the pinned compiler rather than the upgrade-dependent `ESNext` alias. Do not add a transpiler, bundler, or blanket polyfill layer as part of this baseline change.

**Reason:** A named standard gives the requested modern output while keeping dependency upgrades reproducible. Tauri propagates the minimum-system setting to the bundle metadata and macOS deployment target, so a duplicate CI environment override is unnecessary.

**Rejected alternatives:** Retaining `ES2019`/macOS 10.15, using floating `ESNext`, changing the independent module output without a module-format need, or introducing a framework/bundler merely to change the compiler target.

**Implications:** The shared application, test, and build configs inherit `ES2025`; a static regression locks it together with the macOS 12.0 floor. TypeScript target/lib settings do not polyfill APIs or guarantee that the system WKWebView shipped with every macOS 12 point release implements all ES2025-era features. Review new syntax and runtime APIs individually and retain fallbacks where needed. Keep automated deployment-floor checks; arrange minimum-version runtime acceptance through user testing without taking over their desktop, and record unverified runtime coverage honestly. A future compiler upgrade must not silently move this fixed target.

## Decision: Validate without interrupting the user's desktop

**Status:** Accepted; explicit standing user preference on 2026-09-10

**Decision:** Do not perform UI tests that control desktop windows, focus, mouse or keyboard, or otherwise interfere with the user's normal computer use. Continue appropriate unit tests, type checks, builds and headless checks that do not disturb the desktop. For interactive/native acceptance, provide a local installer and let the user install and verify it themselves. Do not launch that installer or drive the installed app for testing unless the user later explicitly requests those interactions.

**Reason:** The user considers disruptive computer-control tests unnecessary and prefers to validate a local package personally.

**Implications:** This supersedes older mandatory agent-driven native smoke tests. A local build is not a public release and does not authorize installation. Report package/build success separately from user acceptance, which stays pending until feedback; do not block delivery on taking over the desktop. Historical native smoke evidence remains historical. Follow the independent standing preference against downloading/verifying GitHub-built attachments.

## Decision: Releases require a new version and five assets

**Status:** Accepted; explicit user requirement

**Context:** Earlier releases accidentally contained only Windows assets, and Chinese release text once became question marks.

**Decision:** A source push is not a release. Formal releases use a new SemVer tag, four build runners, five desktop assets and correct UTF-8 text. Confirm successful CI and Release publication. Effective 2026-09-10, the user's standing preference supersedes independent post-upload attachment verification: do not download GitHub-built attachments or separately check their downloads, sizes, digests, file signatures or package metadata unless explicitly requested later. Existing automated workflow checks remain in place.

**Reason:** The product promises Windows, macOS Intel/Apple Silicon, AppImage, and deb availability.

**Rejected alternatives:** Uploading only the local Windows installer, moving an old tag, or manually dispatching and assuming artifacts became Release assets.

**Implications:** Follow [`RELEASE.md`](RELEASE.md). Never overwrite or move a published tag or Release. Each subsequent formal release requires a new version and tag; the current release/source relationship belongs in `CURRENT_STATE.md`. Historical attachment verification does not authorize repeating it in future releases.
