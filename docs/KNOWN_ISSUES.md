# Known Issues and Limitations

See [remaining work](TODO.md) for planned follow-up and the [current handoff](CURRENT_STATE.md) for verification results.

## Historical volume on Gate and Bybit stock perpetuals

The [2026-12-28 audit and CSV evidence](audits/2026-12-28-perpetual-volume/README.md) cover 708 listings. Gate returned some candles before the current listing, inconsistent weekly totals and truncated fractional contracts. Bybit showed only small weekly differences. The user rarely uses Gate and deferred changes. No implementation is scheduled.

## ANTA artwork for two exchange listings

Bybit's `ANTAUSDT` identifies Antalpha Platform Holding Company. Gate's `ANTA_USDT` identifies ANTA Sports (02020.HK). Both display as `ANTAUSDT.P`, with separate names, exchanges, prices and chart selections. Older automatic ANTA rows bind to Bybit when a Bybit mapping was saved and otherwise to their saved Gate mapping. Each listing still shows a code badge because the artwork catalog currently keys both by `ANTA-USDT-PERP`. [Bybit listing](https://announcements.bybit.com/en/article/new-listing-listing-of-antausdt-on-bybit-tradfi-perpetual-on-nov-17-2026-1-00pm-utc--art5bd266291033/) · [Gate contract](https://www.gate.com/en-uk/futures/USDT/ANTA_USDT)

## No normal main/PR CI and incomplete CI checks

**Symptom:** The desktop workflow triggers only for manual dispatch or `v*` tags. It now runs the complete TypeScript/frontend `npm run check`, but it still does not run Rust fmt/test/check/clippy.

**Impact:** A pushed main commit can have no GitHub status even when local verification was performed; Rust quality regressions may be discovered only at release time.

**Current evidence:** See the dated verification snapshot in [`CURRENT_STATE.md`](CURRENT_STATE.md); query GitHub again for a future commit.

The [v1.8.2 workflow](https://github.com/ArchLinuxStudio/btc-price-monitor/actions/runs/50636972887) succeeded with a runtime warning. GitHub runs `actions/checkout@v4`, `actions/setup-dotnet@v4` and `actions/setup-node@v4` on Node 24 because their declared Node 20 runtime is deprecated. The frontend checks still use the Node 20 toolchain selected by the workflow. Update the three action versions during CI maintenance and verify the matrix again.

**Workaround:** Run the checks in `AGENTS.md` relevant to changed behavior and retain their results in `CURRENT_STATE.md`. Reuse passing checks for unchanged code; keep native acceptance separate and user-performed.

## Unsigned artifacts

**Symptom:** Windows may show SmartScreen and macOS may show Gatekeeper warnings; macOS is not notarized.

**Impact:** Installation friction and lower distribution trust.

**Workaround:** Users can evaluate development builds knowingly; do not bypass OS security controls in application code.

**Next direction:** Configure protected CI signing/notarization secrets before broad distribution.

## Cross-platform runtime acceptance is incomplete

The user confirmed Windows CPU temperature readings on an earlier build. Installed-app checks still include the bundled PawnIO driver, fan readings, login startup, sections, drawing tools, history loading and multi-device sync. The [current handoff](CURRENT_STATE.md) distinguishes automated coverage from native runtime checks.

**Impact:** Tray integration, native TLS and proxy handling, fonts, and window-manager behavior may differ by target.

**Not fully verified:** The fixed ES2025 output and runtime API surface on the minimum supported macOS 12.x system WKWebView and representative Linux WebKitGTK versions; native proxy and TLS behavior on macOS and Linux, Bybit/Gate/OKX public WebSockets and historical K-line requests; the stock-perpetual search/add/display flow; the compact tray-opened About window and its exact-URL repository opener; quote-row mouse drag ordering in a real Tauri WebView on each platform; the pointer-captured screen/work-area-bounded quote-height drag under macOS/Linux window managers; the new chart/main dual-window placement, maximize, always-on-top, close-to-hide, wheel/keyboard zoom, and pointer-captured candle pan interaction in a packaged Tauri runtime outside Windows; and all Wayland tray/always-on-top combinations on those platforms. The release workflow checks the macOS 12.0 deployment target in the generated DMGs. Testing on macOS 12.x still requires a compatible machine.

**Next direction:** Provide packages for user-performed acceptance on real target systems, including macOS 12.x; automated checks must not take over the user's desktop. Do not “fix” a platform by widening CSP or claiming TypeScript `target` supplies runtime polyfills.

## GitHub CLI in a custom Windows directory

Earlier development builds only checked `Program Files\GitHub CLI\gh.exe`. A signed CLI on D: could authenticate successfully in the terminal while Settings still asked for installation. The fixed Windows build can discover the signed executable on the local PATH. Use the same OS account for the terminal and monitor. After an upgrade of the CLI, exit the monitor via the tray and reopen it to refresh the protected copy. The installer leaves the original CLI and its credentials untouched.

## Login autostart registration and runtime acceptance

**Custom Windows directories · 2026-12-16**  Earlier installers accepted D: and other custom paths while task registration rejected executables outside Program Files. This produced “保存时发生错误，已重新读取当前状态。” even after reinstalling. Install the current version and enable login startup in Settings. For a same-version repair, select “Add/Reinstall components”. The installer supplies a protected copy for login. Settings distinguishes missing startup files, insufficient access and task ownership conflicts. Actual login acceptance remains pending.

**Fixed in the 2026-11-16 local preview:** Task Scheduler can normalize `RegistrationInfo.URI` to the registered task path. Comparing only the original custom marker rejected a valid installed task, causing “无法读取开机启动状态，请重试。” and disabling the switch. Ownership checks now accept the canonical path or legacy marker at the exact product/SID task path, with principal/action validation retained; uninstall cleanup follows the same rule. Read-only querying reproduced the failure and confirmed the corrected state on the same task. No live startup registration was modified for testing.

The settings switch manages the current user's startup registration, not a service before login. Windows now uses an InteractiveToken/highest-level scheduled task because ordinary HKCU Run cannot reliably start a requireAdministrator application. The registered identity is the account running the elevated app; using another administrator's credentials does not configure startup for the original standard-user account. System policy, a disabled task or macOS launchd overrides may suppress startup. Linux AppImages must remain at the registered path. Real login acceptance remains user-performed; tests never register tasks on this development machine.

## Chart history availability by exchange

The optional [OKX TradFi pre-listing series](MARKET_DATA.md#okx-tradfi-reference-history) depends on an unsigned web chart request. OKX can change its availability, schema or depth independently of the documented trading API. If it fails, the existing traded bars remain usable. Retry the older request or turn off the reference switch in chart settings. A successful empty result simply ends that series.

The chart supports Coinbase, Bybit, Gate, OKX, Bitget and [Eastmoney](MARKET_DATA.md#eastmoney-dow-index-and-dia). A pinned listing can open a chart before the first quote arrives. Eastmoney supplies delayed DJIA and DIA data. Its one-minute endpoint covers only the latest regular session. A row pinned to Kraken, Bitstamp or Bitfinex displays the selected exchange and an unavailable-history message.

**Impact:** BTC/ETH can temporarily have no chart while a backup USD exchange is the active displayed source, even though the main live price remains available.

The [candle coverage table](MARKET_DATA.md#historical-candlestick-viewer) lists supported intervals and sources. Substituting another exchange would make the chart describe a different product or provider.

**Next direction:** Add a provider only with a product request, current official exact-symbol/history semantics, narrowly scoped native requests, and parser/security tests. Never “solve” this limitation with cross-source substitution, a guessed symbol, or wildcard CSP.

## Current-candle synchronization: remaining data and acceptance limits

**Resolved regression:** The first current-price implementation streamed a separate quote line while candles remained at the initial history snapshot. It diverged from the newest candle close, visibly on 1m charts. Earlier axis-geometry tests missed this equality. The source correction is complete; do not treat it as an open implementation task or restore the old split. Its regression-prevention contract is in `DECISIONS.md`.

Real matching-bucket quotes and source OHLC reconciliation keep the latest candle and guide aligned. Missing new buckets retain the last actual close with “同步 K 线…”. For DJIA and DIA, the guide follows the last reported candle. The delayed ticker never changes that candle or triggers a rollover based on local time.

**Remaining boundary:** Quote updates only contain observed last prices, so the source's recent OHLC refresh repairs missed extrema and closed buckets. After a prolonged outage the bounded recent page may leave a real history gap; never interpolate it. No valid quote means no guide, and stale values say “报价滞后”. Packaged and macOS/Linux live-provider acceptance remains incomplete.

## Chart history availability and loading time

Zooming out or panning toward older history reads eligible local data or loads one page at a time from the selected exchange. Each page renders as it arrives. Productive network batches credit request time toward a 500ms interval. Fully cached batches skip this delay. The chart keeps loaded history in memory for the selected series without a fixed total. Very large ranges, especially at minute intervals, take more time and memory. Reset or return to the latest candles to stop outstanding demand.

Historical candles remain cached until replaced or removed outside the app. Exchange corrections to older candles may therefore remain unseen. The chart always requests a fresh snapshot for the latest page and falls back to network requests if a cache lookup fails. A full disk or removal of application data can interrupt persistence. The one-time import only sees legacy ranges that are still accessible in this app's WebView under the same OS account. The old store remains intact and may occupy extra disk space. The cache does not enable offline market data startup.

**Sparse history:** An empty Coinbase/Gate bounded window advances the scanned range without fabricating candles or alone proving the instrument exhausted. A valid Bybit/OKX/Bitget end-only older-history empty result confirms the start of the requested series. On Eastmoney, exhaustion marks the end of available coverage for that interval. It cannot establish the listing date. When [OKX TradFi history completion](MARKET_DATA.md#okx-tradfi-reference-history) is on, the first empty trade page starts a separate search for pre-listing reference prices. If a four-page batch contains sparse/empty pages and remains insufficient with unconfirmed origin, the user can continue loading. Network failures retain the chart and allow retry. Provider proof rules are authoritative in `MARKET_DATA.md`.

**Pan/start semantics:** Both edges permit blank space until one complete end-candle slot remains. The 2026-09-08 cache-first “已加载起点” marker was rejected by the user and corrected on 2026-09-09: only the confirmed earliest retained candle gets “历史起点”. Confirmed completion removes the continue action and stops both demand and prefetch. Both margins stay free of candles. The right margin displays projected times at the selected interval, while the left margin omits time labels. A failed/nonadvancing demand page or unfinished batch containing sparse/empty pages pauses automatic continuation until explicit retry or loaded-range/reset recovery; retain the held-pointer retry regression. Fully productive batches use the paced automatic continuation above.

**Origin evidence limitations:** Coinbase trade-ID/cursor verification and Gate contract creation metadata give conservative same-source lower bounds. Bybit/OKX/Bitget end-only older-history empty results cover all older timestamps for that series. OKX verifies trade and reference boundaries independently. Coinbase/Gate probe only on the first empty page, so nonempty short pages no longer wait for origin metadata before rendering. That empty-page origin query can still wait on the provider. A missing/failed/contradictory metadata probe leaves origin unconfirmed and the status says so; reloading creates a new probe opportunity. Do not replace this with one empty window, `before=0` Coinbase trades, Bybit formal `launchTime`, or a cache cap. Metadata 429/403 preserve candles and impose a one-time navigation cooldown. See `MARKET_DATA.md` for the precise contract and `CURRENT_STATE.md` for current verification.

**Advance buffer:** The selected chart targets two viewport widths of older candles (`ceil(viewport.count × 2)`, clamped to 480–1,920), refilling by whole pages with a 250ms interval between speculative network starts. Local hits can continue immediately. Empty/nonadvancing/error responses or four insufficient sparse pages pause prefetch. Full productive pages do not consume that sparse budget, and successful demand can resume it. HTTP 429/403 pause older requests for 60 seconds/10 minutes in the current navigation instance. This is not a provider-wide limiter across deliberate chart reloads, main feeds, or other applications. Slow provider responses, sparse history and fast navigation beyond the adaptive buffer can still require a visible load; the chart does not promise an offline copy of all exchange history.

Zoom-out stops at the [minimum bar spacing](DECISIONS.md#minimum-bar-spacing-2026-12-29). Pan or jump to a date to inspect earlier history. A short series may leave blank space beside the available candles.

## Stock-related products are exchange derivatives, not shares

**Symptom:** Entries such as `MUUSDT.P` display a USDT-settled perpetual on Micron from the selected Bybit, Gate or OKX market. OKX TradFi also includes ETF/index and commodity contracts.

**Impact:** Contract price, trading hours, funding, leverage, liquidity, regional eligibility, and counterparty risk can differ from the underlying stock. Availability can also change by exchange or jurisdiction.

**Current behavior:** Each watchlist row includes the quote currency in its ticker and marks perpetuals with `.P`. The exchange appears below the ticker. Daily change uses the selected contract exchange's own UTC+0 open. The app never claims share ownership and never borrows a stock-market open.

**Constraint:** Bybit/Gate/OKX equity symbols merge only when their canonical ticker, class, market type and quote currency agree. Similar aliases such as `AAPL` and `AAPLX` remain separate products rather than guessed equivalents. Other OKX perpetual classes have distinct IDs.

## Entirely delisted persisted products are not auto-removed

**Symptom:** If a previously selected stock-related contract disappears from every successful live directory, the saved row remains instead of being silently deleted.

**Impact:** The user may need to remove an unavailable row manually. Legacy Bybit/Gate-only entries can retain an old code and reconnect/fail until stale. A successful OKX directory that no longer lists a selected product clears its OKX mapping to `null` and stops querying that mapping, while retaining the row and order.

**Reason:** The refresh path preserves user selection and distinguishes failed source directories from authoritative mapping removal. A transient OKX spot/swap directory failure retains its last exact mapping; it must not be treated as successful delisting evidence. Regional availability may differ.

**Next direction:** Add explicit unavailable-product UI only with a product request and provider-specific delisting evidence; do not guess a replacement symbol.

## Windows games covering the monitor

An overlapping topmost game can move ahead of an already topmost desktop window. The [native monitor timer](DECISIONS.md#windows-monitor-order-over-borderless-games-2026-12-30) checks for this in the Windows build. In borderless or windowed mode, allow a check interval after switching to the game. A game that repeatedly reorders itself can cover the monitor again. True exclusive fullscreen can exclude ordinary desktop windows entirely. Keep the monitor visible on another display if the game requires exclusive fullscreen.

**Project Zomboid on NVIDIA OpenGL.** The game can cover the monitor even with borderless mode selected and the monitor already above the game in Windows. Window order and mouse hit tests cannot establish which pixels reach the display. For comparison, try a regular window smaller than the display. If that restores the monitor, one workaround to test in NVIDIA Control Panel is **Manage 3D settings → Program Settings → ProjectZomboid64.exe → Vulkan/OpenGL present method → Prefer layered on DXGI Swapchain**. Record the original selection, apply the change and restart the game. Restore the original selection if performance suffers or the monitor is still missing. Leave global settings alone. A [Project Zomboid report](https://www.reddit.com/r/projectzomboid/comments/1yj0nc9/need_help_with_borderless_problem/) describes an Alt+Tab issue and a [separate OpenGL report](https://github.com/libsdl-org/SDL/issues/12791) describes missing overlays.

In a Project Zomboid test, layered DXGI restored visibility but introduced flicker and tearing. Hiding the monitor did not resolve the stutter. Returning to Auto left the monitor obscured in that game. World of Tanks displayed the monitor on Auto. Leave working profiles unchanged.

The Windows **设置 → 游戏兼容** tab can try the same per-game setting for detected games with an existing NVIDIA profile. Select **恢复原设置** to undo changes made through the app. Restart the game after a change. A shared profile affects every executable listed in the confirmation. If the user changes the setting externally, **清除记录** removes only the local backup. Recognition is heuristic and exclusive fullscreen remains unsupported.

## Linux and hidden-window OS limitations

**Symptom:** Some Linux/Wayland environments may not show a tray icon or may constrain always-on-top. Operating systems may throttle a hidden WebView.

**Impact:** Tray discovery and background tick processing can vary even though the process remains alive.

**Cause:** Desktop StatusNotifier/AppIndicator/compositor support and OS power/background policy.

**Workaround:** Document supported desktop expectations. On restore/online/visibility, the app reconnects and refreshes. It cannot override UAC/security desktop, lock screens, exclusive fullscreen, or arbitrary compositors.

## System-status sensor coverage

CPU/memory usage and network transmit/receive throughput are available through normal OS counters. Windows bundles a LibreHardwareMonitorLib 0.9.6 CPU/DIMM collector, the installer supplies the official PawnIO dependency, and release startup requests administrator permission. Existing WMI remains fallback, and NVIDIA utilization/temperature use NVML. Settings distinguishes unreadable sensors and failures; missing drivers direct the user to rerun the application installer. Memory means system RAM/DIMMs, never GPU VRAM. Missing sensors remain `—`; no ACPI/board reading or DIMM threshold is substituted. A driver cannot add a sensor to an unsupported DIMM or guarantee SMBus access on every motherboard.

The user confirmed on 2026-11-14 that CPU temperature works with the prior helper preview after driver/admin setup; memory still reports no readable sensor. This is user acceptance of CPU sampling, not confirmation that the four DDR4 DIMMs have accessible temperature sensors. Earlier helper checks without the driver are historical. Default-elevation, integrated dependency installation and elevated-login-task acceptance remain pending the new installer. The agent has not installed a driver, created a login task or launched the native app/installer for testing.

Windows CPU fan visibility depends on the motherboard and PawnIO access. The [Z790 D DDR4 mapping](../native/temperature-helper/README.md#cpu-fan-identification) is provisional and needs comparison with CPU_FAN in the firmware. The Settings temperature status does not indicate fan support. On Windows and Linux, NVIDIA RPM requires both fan count and [RPM queries](https://github.com/NVIDIA/go-nvml/blob/main/pkg/nvml/nvml.h#L6132-L6154). This is driver-reported speed. A driver exposing only percentages cannot supply RPM. Existing Windows LHM/OHM WMI providers can supply fan readings when available. The app keeps GPU utilization, temperature and fan RPM on one adapter even if another provider has more fields.

Linux also reads [hwmon](https://docs.kernel.org/hwmon/sysfs-interface.html) fan inputs with CPU labels and supported graphics device identity. Unlabeled motherboard channels stay unavailable. macOS lacks an identified fan source. Linux and macOS retain explicitly identifiable sysinfo temperatures. Unsupported readings display `—`. Upload/download rates sum non-loopback interfaces and include LAN traffic. Virtual/VPN interfaces may account for the same traffic more than once. Non-Windows real-target acceptance remains pending.

## Unused native minimize command

**Symptom:** `minimize_window` remains in `src-tauri/src/lib.rs`, `build.rs`, and custom permission metadata, but the frontend no longer has or invokes a minimize button.

**Impact:** Small unnecessary IPC surface and maintenance ambiguity; no current behavior failure.

**Cause:** The title-bar button was replaced by watchlist management while native compatibility code remained.

**Current action:** None in this checkpoint.

**Next direction:** Remove it consistently in a scoped maintenance change, or document a renewed caller if the product requirement changes.

## Exchange network diagnostics

Both REST and WebSocket upgrades use the Rust client. Native TLS trust and proxy behavior may differ from the browser, especially with PAC, WPAD, protocol-specific settings or private CA certificates. The client uses bundled public roots. Never hardcode proxy addresses or disable certificate verification.

**Windows login recovery · 2026-12-30** Earlier builds could keep retrying the initial direct connection after the system proxy started. Windows now checks the current user's static proxy settings and replaces the shared client on change. Existing environment overrides retain reqwest's precedence. To exercise recovery, run `cargo test --locked --manifest-path src-tauri/Cargo.toml live_login_route_recovery -- --ignored --nocapture`. This test stalls initial connections locally, then uses the actual Windows route for Coinbase in both sessions. It never changes the registry or runs the login task.

For a deliberate read-only check against public exchanges, run `cargo test --locked --manifest-path src-tauri/Cargo.toml live_market_smoke -- --ignored --nocapture`. It prints availability, counts and connection results. Check each provider separately since quiet markets may not send a trade during the observation period. The test does not start a WebView or read stored watchlists.

## Benign MSVC linker message

**Symptom:** Windows Rust build/test can print a `linker_messages` warning containing Chinese text about creating an import library and `.exp` object.

**Impact:** None observed; cargo test/check/clippy and release build pass.

**Workaround:** Do not misreport it as a Clippy or application warning. Reinvestigate only if it changes severity or accompanies a build failure.

## Older published Release text mismatch

**Symptom:** Older Release bodies emphasize Windows and may show a space-form Windows filename (`Crypto Top_...`) while the actual v1.1.0+ asset uses `Crypto.Top_...`; all five assets are present.

**Impact:** Documentation confusion, not a missing binary.

**Workaround:** Use the actual asset list, not copied body text, when downloading.

**Next direction:** `v1.6.2` now has a verified UTF-8 Release body listing all five exact asset filenames. If the user requests historical cleanup, update older Release text individually and verify each page afterward.
