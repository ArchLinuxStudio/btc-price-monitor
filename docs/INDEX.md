# Development Documentation Index

Start here instead of reading every document. Repository documentation is the persistent context for a new development thread.

## Document map

| Document | Stability | Read when… | Authority |
| --- | --- | --- | --- |
| [`../AGENTS.md`](../AGENTS.md) | Stable | Starting any substantial task | Agent workflow, core guardrails, standard commands |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Stable | Changing modules, native integration, UI structure, state flow, or security boundaries | Overall system architecture and module ownership |
| [`MARKET_DATA.md`](MARKET_DATA.md) | Stable/domain | Changing exchanges, parsers, failover, UTC change, product mappings, or network policy | Market-data semantics and provider behavior |
| [`DECISIONS.md`](DECISIONS.md) | Stable | A constraint seems odd, or an alternative design/framework/source is being reconsidered | Accepted decisions, user requirements, rejected alternatives, compatibility rules |
| [`RELEASE.md`](RELEASE.md) | Stable/operational | Building packages, changing versions/CI, tagging, or publishing | Release procedure, artifact names, and release-specific pitfalls |
| [`CURRENT_STATE.md`](CURRENT_STATE.md) | Volatile | Restoring the latest checkpoint or determining what just happened | Current objective, Git snapshot, verification evidence, and next action |
| [`TODO.md`](TODO.md) | Volatile | Choosing or scoping the next authorized task | Remaining executable work and completion criteria |
| [`KNOWN_ISSUES.md`](KNOWN_ISSUES.md) | Mixed | Diagnosing a known limitation, platform issue, API issue, or environment anomaly | Current bugs/limitations, workarounds, and investigation history |
| [`../README.md`](../README.md) | User-facing | Installing, running, or understanding public features | End-user behavior and public data-source overview |

## Selective reading routes

- UI/layout change: `CURRENT_STATE.md` → `ARCHITECTURE.md` → compact-UI entries in `DECISIONS.md` → relevant UI tests.
- Chart workspace or drawing sync: read the [current handoff](CURRENT_STATE.md), then the chart and drawing-sync module entries in [ARCHITECTURE.md](ARCHITECTURE.md). See [drawing sync decisions](DECISIONS.md#personal-github-backup-of-chart-drawings-2026-12-02) for timestamp handling and migration. [TODO.md](TODO.md) tracks interactive acceptance.
- For indicators, templates and replay, start with [local calculations](DECISIONS.md#local-chart-indicators-2026-12-28), [templates and display](DECISIONS.md#chart-templates-inspection-and-display-2026-12-29) and [replay and date navigation](DECISIONS.md#chart-replay-and-history-navigation-2026-12-29). See the [chart guide](../README.md#k-线与绘图) for the controls.
- For the chart context menu, comparison baseline, anchored VWAP, range statistics and separators, see [anchored analysis](DECISIONS.md#anchored-analysis-and-chart-inspection-2026-12-29). The [trend and momentum studies](DECISIONS.md#trend-and-momentum-studies-2026-12-29) extend the indicator library.
- See [candle patterns and single-bar analysis](DECISIONS.md#candle-patterns-and-single-bar-analysis-2026-12-30) for the local matching rules, replay boundaries and volume confirmation.
- For price profiles, time at price and pivot levels, see [calculation and range choices](DECISIONS.md#price-distributions-and-key-levels-2026-12-31) and the [chart controls](../README.md#价格分布与关键价位).
- For replay practice, see the [session and fill rules](DECISIONS.md#replay-trading-practice-2026-12-31) and the [practice guide](../README.md#回放模拟练习).
- For appearance templates and chart-only PNG export, see [rendering choices](DECISIONS.md#chart-appearance-and-local-snapshots-2026-12-31) and the [controls](../README.md#图表外观与快照).
- Chart zoom/pan change: `CURRENT_STATE.md` → zoom/pan/blank-space decisions in `DECISIONS.md` → `src/chart-viewport.ts`, `src/chart-navigation.ts`, `src/chart.ts` and their focused tests. Read `MARKET_DATA.md` only if history/source semantics change.
- For chart restoration, distinguish [the saved interval](DECISIONS.md#remember-the-chart-interval-2027-01-01), [the position after an interval change](DECISIONS.md#position-after-changing-the-chart-interval-2027-01-02) and [restoration across listings](DECISIONS.md#remember-chart-zoom-and-historical-time-2027-01-01). Start with `src/chart-view-preference.ts` and `tests/chart-navigation.test.ts`.
- For [symbol details](DECISIONS.md#chart-symbol-details-2027-01-02), see [statistics providers and validation](MARKET_DATA.md#chart-symbol-details) and the [user guide](../README.md#品种详情).
- Exchange or price semantics: `CURRENT_STATE.md` → `MARKET_DATA.md` → relevant entries in `DECISIONS.md` → `src-tauri/src/market/` and `tests/market-client.test.ts`.
- See [DJIA and DIA](MARKET_DATA.md#eastmoney-dow-index-and-dia) for the fixed Eastmoney listings, delayed regular-session feed, New York calendar, quote units and intraday limits.
- For intermittent USD/CNH prices, check [Bitget bid age and pair confirmation](MARKET_DATA.md#bitget-forex-cfds). For Windows login failures across multiple feeds, check [proxy recovery](KNOWN_ISSUES.md#exchange-network-diagnostics).
- For perpetual history, check [OKX volume units and weekly totals](DECISIONS.md#okx-perpetual-volume-in-underlying-units-2026-12-28) and [TradFi reference history](MARKET_DATA.md#okx-tradfi-reference-history). The [Bybit and Gate audit](audits/2026-12-28-perpetual-volume/README.md) includes the sampled contracts, weekly findings and the decision to defer Gate changes.
- Watchlist/search/persistence: `CURRENT_STATE.md` → `ARCHITECTURE.md` → `src/watchlist.ts` and its tests.
- For the two monitor lights, see [quote availability and the US session](DECISIONS.md#us-stock-session-lamp-2027-01-01). Check the calendar in `src-tauri/src/market/us_session.rs` and the hint interaction in `src/monitor-status.ts`.
- Tray/window/native behavior: `CURRENT_STATE.md` → `ARCHITECTURE.md` → relevant decisions → `src-tauri/src/lib.rs`.
- For games covering the monitor, distinguish [Windows window order](DECISIONS.md#windows-monitor-order-over-borderless-games-2026-12-30) from [per-game NVIDIA profiles](DECISIONS.md#per-game-nvidia-presentation-2026-12-30). See [compatibility limits](KNOWN_ISSUES.md#windows-games-covering-the-monitor) before changing a profile.
- For Windows custom install paths, see [login startup](KNOWN_ISSUES.md#login-autostart-registration-and-runtime-acceptance), [GitHub CLI setup](KNOWN_ISSUES.md#github-cli-in-a-custom-windows-directory) and the installer checks in [RELEASE.md](RELEASE.md).
- Build or publish: `CURRENT_STATE.md` → `RELEASE.md` → `KNOWN_ISSUES.md`.
- Settings/system status/temperature: `CURRENT_STATE.md` → `ARCHITECTURE.md` → relevant `DECISIONS.md` entries; for Windows collector/driver work also read `native/temperature-helper/README.md` and `native/pawnio/README.md`.
- New feature proposal: `CURRENT_STATE.md` → `TODO.md` and `DECISIONS.md`; do not infer authorization from an optional idea.

## Single-source rules

- Exact dependency and package versions: `package.json`, lockfiles, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.
- Exact current code behavior: source and tests. Documentation records intent and boundaries, not copied implementations.
- Current Git/verification snapshot: `CURRENT_STATE.md`, checked against live `git status` and rerun commands before relying on it.
- Release workflow mechanics: `.github/workflows/build-desktop.yml`; `RELEASE.md` explains how and why to operate it.
- Historical commits/releases: Git and GitHub, not a copied chronology in the docs.
- Checkpoints: keep `CURRENT_STATE.md` focused on the present task, exact dirty work, latest applicable verification and next action. Retire superseded build/test chronology to existing Git history. Ignored `artifacts/` evidence is local convenience, not a second context system or files guaranteed to exist in another clone.

`CODEX_CONTEXT.md` was retired during the 2026-08-22 checkpoint after its useful content was split into this system. Do not recreate another all-in-one thread transcript.
