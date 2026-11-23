# Current Development State

## Closed-thread handoff — 2026-11-23

The user ended this development thread and authorized documentation cleanup plus a local source commit. All requested implementation is complete; next work starts from new requirements or user acceptance feedback. This handoff includes the product icons, two-by-two footer, autostart read fix, chart window controls and OKX integration described below. It preserves the preceding settings/system-monitoring work.

- Internal version remains **1.7.0**. This preview differs from the published v1.7.0; no version bump, push, tag, workflow dispatch or Release publication is part of this handoff.
- The handoff is based on `373f868` (preceded by settings/monitoring implementation `4af3c2d`). Use `git log -1` and `git status --short --branch` for the final local commit and current checkout state; do not copy an older chat's Git status.
- The last repository-recorded Release is [v1.7.0](https://github.com/ArchLinuxStudio/btc-price-monitor/releases/tag/v1.7.0), tag source `88abeac779cd29047b7e64ecd66e49e3062a523a`. It predates chart improvements and this thread. Remote publication was not re-queried for this local handoff. A future release requires new authorization and a new version under [RELEASE.md](RELEASE.md).

## Delivered behavior

| Area | Final behavior | Main source / authoritative detail |
| --- | --- | --- |
| Product icons | Shared decorative 14px circles in quotes and management/search. Local artwork covers MU.P and verified crypto/company/fund identities. Missing or failed images use a deterministic code badge. Long symbols retain compact sizing. | `src/product-icons.ts`, generated `src/product-icon-catalog.ts`, `assets/product-icons/`, `scripts/product-icons.ts`; [coverage](../assets/product-icons/COVERAGE.md) and [DECISIONS.md](DECISIONS.md) |
| System-status layout | Two rows / two columns: network + CPU above memory + GPU. Upload/download share one line; usage and temperature share each hardware line. Width 208px, footer 44px, 9px numbers, automatic heights 136/169/202px and management cap 170px remain unchanged. | `src/main.ts`, `src/styles.css`, `tests/ui.test.ts`; [ARCHITECTURE.md](ARCHITECTURE.md) |
| Windows autostart | The ownership check accepts Task Scheduler's canonical registration URI and the legacy marker at the exact per-user task path, retaining principal/action validation. New task definitions use the canonical URI; uninstall cleanup matches both forms. This fixes the state-read error and disabled switch. | `src-tauri/src/autostart/windows_task.rs`, `native/pawnio/cleanup-tasks.ps1`, `scripts/check-windows-startup*.ps1`; [KNOWN_ISSUES.md](KNOWN_ISSUES.md) |
| Chart window | Normal decorated taskbar/application-switcher window with native minimize/maximize/close and in-page minimize/close. Logical open state survives minimization/app switching; reopening reuses the window. Close/Escape hides and restores the monitor. On macOS, the open/minimized chart enables the Dock entry and close returns to Accessory. | `src-tauri/src/lib.rs`, chart capability/configuration, `src/chart.*`; [DECISIONS.md](DECISIONS.md) |
| OKX markets | Separate crypto USDT spot and crypto/TradFi USDT perpetuals, with exact official instrument/class mappings. Crypto spot displays `BTC/USDT`, perpetuals `.P` / `USDT永续`; fixed real-USD BTC/ETH remain separate. Equity coverage merges only by matching canonical identity; other classes have distinct IDs. | `src/watchlist.ts`, `src/product-labels.ts`, `src/main.ts`; [MARKET_DATA.md](MARKET_DATA.md) |
| OKX prices/charts | Public/keyless catalog, one ticker WebSocket with batched arguments and ACK/raw-ping handling, REST fallback, same-source current UTC-day opens, and exact-source history/live chart prices. Daily candles explicitly use `1Dutc`; older history uses exclusive cursors. Only OKX's exact HTTPS/WSS origins were added to CSP. | `src/price-feed.ts`, `src/candle-history.ts`, `src/chart-current-price.ts`, `src/chart-selection.ts`, `tests/okx.test.ts` |

The existing Bybit chart-selection defect is **fixed**: validated official aliases such as the repository's `AMDSTOCKUSDT` fixture survive selection creation/serialization/parsing and are sent unchanged to history requests, including products with other source mappings. It is no longer an open TODO. This fixture is not a claim about today's online directory.

OKX directory failures preserve saved mappings. A successful directory response confirming disappearance clears the OKX mapping while retaining the selected row/class/order. Display-only reorder does not reconnect feeds; mapping changes do. The combined USD/USDC book is excluded. No framework, bundler or general native window permission was added; the main monitor remains tray-only and only tray Quit exits.

## Catalog and artwork boundaries

- The 2026-11-15 Coinbase/Bybit/Gate snapshot has artwork for **404/404 real-USD crypto** and **364/473 stock-related perpetuals**. The 109 missing stock identities are listed in [COVERAGE.md](../assets/product-icons/COVERAGE.md). The bundle contains **788 exact mappings / 783 distinct referenced images**, including inactive/preloaded identities that are not thereby made selectable.
- The 2026-11-17 OKX snapshot passes strict filters for **300 crypto USDT spot, 290 crypto USDT perpetual, 226 stock/ETF/index perpetual and 9 commodity perpetual** products. Forex/bond classes appear only if qualifying products are actually listed. These dated counts are evidence, not application limits or a current-catalog promise.
- The OKX snapshot's runtime artwork coverage is **4/300 crypto spot, 4/290 crypto perpetual, 186/226 equity perpetual and 0/9 commodity perpetual**. BTC/ETH/SOL/XRP reuse explicitly verified crypto artwork; remaining unmatched products use code badges. Do not claim all new products have logos or infer identity from a shared ticker.
- Artwork provenance, original metadata/hashes, transformations and notices are in `assets/product-icons/`. TradingView was a presentation/identity reference, not a runtime image source. Brand assets are not relicensed by the app's GPL license.
- `npm.cmd run icons:generate` regenerates the exact local map from source JSON. `npm.cmd run icons:audit` audits live catalogs, or accepts a saved catalog path; it separates perpetual classes and uses the runtime icon lookup. Icon generation/build require tracked assets, not ignored research downloads.

## Verification retained for this final source

The closing task updates documentation and moves one unused, rejected AltC/OKLO image out of the source asset directory into ignored research storage; no runtime code changes. The correct OKLO image and every source-map input remain intact. SVG-specific Git attributes preserve recorded bytes across checkouts and tolerate upstream trailing whitespace without weakening application-code checks. Reuse the passing implementation checks below; do not rerun unchanged suites or rebuild merely to close the thread. Local logs were re-read during handoff. Ignored evidence is convenient on this workstation, while tracked tests and source are portable.

| Check | Verified result / evidence |
| --- | --- |
| TypeScript and frontend | Strict app/test checks and static emit passed; type checks passed again on 2026-11-22. |
| Market / chart / UI integration | **139/139** focused tests passed on 2026-11-17 across watchlist, prices, history, selection, chart current price, labels/icons and UI. **9/9** OKX regressions passed on 2026-11-22 after adding the exact Bybit alias request assertion. Logs: `artifacts/okx-integration-tests.log`, `artifacts/okx-final-tests-2026-11-22.log`. |
| Native autostart / cleanup | **13/13** autostart Rust tests; **17** fake-COM cleanup cases; settings **9/9** and installer **2/2** tests passed during the fix. Read-only query reproduced the old state-read failure and confirmed the fix on the same installed task. No real task was created, changed, run or deleted. Log: `artifacts/autostart-fix-rust-tests.log`; portable scripts under `scripts/check-windows-startup*.ps1`. |
| Native chart / formatting | Chart selection/caller tests **2/2**, managed-window close test **1/1**, Rust formatting and diff checks passed. Log: `artifacts/chart-window-rust-tests.log`. |
| Headless icons / layout / controls | All **783** referenced images decoded under production CSP; fixed widths/heights, scrolling, search/add, fallback and reorder without reconnect passed. Footer extreme/missing/stale values and two-by-two geometry passed. Chart minimize/close/Escape wiring and clearance passed at 640/960/1280px. Local evidence: `artifacts/product-icons-expanded-preview-2026-11-16/`, `artifacts/metrics-grid-preview-2026-11-16/`, `artifacts/chart-window-preview-2026-11-16/`. |
| Live OKX / actual chart modules | Headless Chromium at simulated `http://tauri.localhost` under production CSP passed REST CORS and port-443 WS ACK/ticker/raw-pong handling. BTC spot/perpetual and XAU perpetual received WS prices plus their own UTC opens, initial/recent/older UTC-aligned candles, and rendered 240 hourly bars with live chart price markers. Main-window fixtures covered 208px geometry, categories, search/add, persistence and reorder. Evidence: `artifacts/okx-research-2026-11-17/`, `artifacts/okx-preview-2026-11-17/browser-results.json` and local probe scripts. |
| Source / icon review | Focused OKX review found no blocking correctness issue. Saved-catalog icon audits preserve earlier coverage and expose new OKX gaps. Logs: `artifacts/okx-icon-audit-legacy.json`, `artifacts/okx-icon-audit.json`. |
| Latest Windows package | `npm.cmd run build:windows` passed on **2026-11-22**, including frontend emit, helper/PawnIO preparation and NSIS. Only the existing MSVC import-library notice appeared. Log: `artifacts/okx-windows-build-2026-11-22.log`. |

These are automated/headless/build results, not native user acceptance. Earlier settings/temperature implementation details and constraints remain in [ARCHITECTURE.md](ARCHITECTURE.md), [KNOWN_ISSUES.md](KNOWN_ISSUES.md), native component READMEs and Git history. CPU temperature was confirmed by the user; RAM still has no readable sensor. Elevation or a driver cannot promise an unsupported DIMM sensor.

## Latest local installer

[Crypto.Top_1.7.0_okx-preview_2026-11-22_x64-setup.exe](../artifacts/okx-preview-2026-11-22/Crypto.Top_1.7.0_okx-preview_2026-11-22_x64-setup.exe)

This is the latest combined Windows preview, including all five changes above and preceding settings/metrics/chart work. It supersedes the older icon/footer/autostart/chart-window previews. It was copied from the successful build and was not installed or launched. It predates only the closing documentation cleanup and removal of that unused image; displayed artwork and runtime code are unchanged. Internal version 1.7.0 does not make it equivalent to the published v1.7.0 artifact.

`artifacts/`, `dist/`, native outputs and downloaded build dependencies remain ignored and are not part of the source commit. Local installer/evidence links may not exist in another clone. Do not download/reverify GitHub-built attachments unless the user later explicitly requests it.

## Next-thread route

1. Read `AGENTS.md` → [INDEX.md](INDEX.md) → this file, inspect live Git, then open only domain docs needed for the new request. No unfinished implementation from this thread needs resuming.
2. Preserve pending user acceptance of installed search/OKX networking, final footer/icons, taskbar/Alt+Tab/minimize/restore, autostart after real login, installer/PawnIO handling and supported macOS/Linux runtime behavior. Do not install/launch/automate native UI or take over desktop input without a new explicit request.
3. [TODO.md](TODO.md) retains only acceptance, release/CI/signing work, unrelated debt and explicitly optional extensions. Do not infer authorization to implement them from this handoff.
4. On a fresh Windows checkout, install normal Node/Rust/MSVC prerequisites and .NET SDK 8, then `npm.cmd ci`. Before direct Cargo checks, generate frontend and temperature-helper resources. `npm.cmd run build:windows` prepares them and PawnIO automatically. The installed app needs .NET Framework 4.7.2+, not the build SDK; exact pins/provenance are in the manifests, lockfiles and native READMEs.
5. A future release requires explicit authorization, a new version and five-platform delivery under [RELEASE.md](RELEASE.md). A local commit or ordinary source push is not a release.
