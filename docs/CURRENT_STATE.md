# Current development state

## Crypto Top v1.8.2 · 2026-12-20

Version 1.8.2 includes the changes since the published v1.7.0 tag. The [user guide](../README.md) covers installation, upgrade and controls. See [release operations](RELEASE.md) for the four build jobs and five packages. The [v1.8.0](https://github.com/ArchLinuxStudio/btc-price-monitor/actions/runs/50635234102) and [v1.8.1](https://github.com/ArchLinuxStudio/btc-price-monitor/actions/runs/50636093018) tags were preserved without a published Release. The mixed BTC and forex test now supplies both transports offline. The root `global.json` selects .NET 8 for the Windows helper to match its locked runtime identifier.

| Area | Behavior and upgrade notes |
| --- | --- |
| Chart zoom | [Instant zoom](DECISIONS.md#instant-chart-zoom) is a permanent user requirement across input methods. Keep the current direct response even if TradingView changes its defaults. |
| Chart drawing tools | Hold Shift to constrain line angles while placing or dragging endpoints. Click a drawing to highlight it. Double-click the plot or choose T to add a note. Double-click its text to edit it. Double-click the time axis or press 0 to reset the view. [Details](DECISIONS.md#angle-constraints-selection-and-text-2026-12-20) |
| Watchlist sections | Right-click a listing to insert a section above it. Double-click the title or press F2 to rename. Drag a quote between groups or reposition a header above or below any quote without moving the listings. Folding keeps the feed active. Deleting a header keeps all listings. Names, order and collapse state persist locally. [Section behavior](DECISIONS.md#organize-the-watchlist-with-sections-2026-12-20) |
| Fan monitoring | The third row of the same `44px` footer shows CPU and GPU RPM. Each reports the highest current reading among identified fans. A reported stop displays `0 RPM` and unavailable data displays `—`. [Support and limitations](KNOWN_ISSUES.md#system-status-sensor-coverage) |
| Windows login startup | For a custom installation outside Program Files, NSIS installs a protected copy for the elevated login task. The same switch manages the task from either launch location. [Windows troubleshooting](KNOWN_ISSUES.md#login-autostart-registration-and-runtime-acceptance) |
| GitHub CLI on Windows | The app can discover a signed `gh.exe` on the local PATH and verify a protected copy. Use the same Windows account for CLI login and the monitor. [CLI discovery](KNOWN_ISSUES.md#github-cli-in-a-custom-windows-directory) |
| Drawing sync | A clean device pulls first. The latest edit or deletion wins for each exchange and product, even after offline changes. Upgrade all devices before editing. The first upload writes v2, which older builds cannot read. [Migration and tie handling](DECISIONS.md#personal-github-backup-of-chart-drawings-2026-12-02) |
| Bitget forex CFDs | A confirmed closing bid displays 休市 and leaves the active markets' connection status intact. An entirely closed list shows 休市. Expired confirmations, missing bids and stale data after reopening retain normal warnings. The separate chart guide keeps its own freshness checks. [Coverage and limits of the session calendar](MARKET_DATA.md#bitget-forex-cfds) |

## Verification

- Local Windows release checks on 2026-12-20 passed strict TypeScript checks, 476 frontend tests and the frontend build using Node 20.20.2, the same runtime as the release workflow. Rust formatting, locked check and Clippy with warnings denied passed. The locked Rust suite passed 52 tests with two opt-in checks ignored. Coverage includes the Linux AppImage startup path and installed-executable fallback, plus Linux hwmon fixtures.
- Windows helper restore passed with automatic framework references enabled and disabled under SDK 8.0.428. The locked graph stays identical with or without the optional system targeting pack. Helper self-tests, login task readback and ownership checks, 20 simulated cleanup cases and CLI path and publisher checks passed. No task was registered, driver installed or desktop app launched.
- A headless browser at 208px covered section creation, renaming with IME, reordering, folding, deletion, flags and persistence. Mock quotes continued while folded without reconnecting. Footer checks covered zero, five-digit, missing and stale RPM. The [Z790 D DDR4 CPU fan mapping](../native/temperature-helper/README.md#cpu-fan-identification) still needs a hardware comparison.
- Headless chart checks covered Shift during placement and editing, selection and overlap, future anchors, multiline IME annotations, undo/redo, reload, editing during reconnect and time-axis reset. Sync checks used mock data. No live drawing repository was modified.
- Sunday 2026-12-20 single and batch Bitget requests returned a USDCNH bid of 6.712 dated Friday at 21:56:48 UTC. Batch replay identified all 62 eligible pairs as closed. A headless browser with that quote and simulated BTC verified mixed LIVE, all-closed 休市, failure warnings and reopening. Calendar tests cover DST transitions, regional pairs and published holidays through 2027-01-01.

## Local Windows build

The unsigned installer is `artifacts/Crypto.Top_1.8.2_x64-setup.exe`. The executable reports 1.8.2. Local checks covered NSIS integrity, elevation, 20 embedded frontend assets, 14 market origins, helper files, licensing and the pinned PawnIO dependency. The local copy and SHA-256 sidecar match the local output.

```text
84b015018a5d903c32c4d2408905811011f8ed47dcdadd66443ae8f845b2db37
```

[Remaining checks](TODO.md) require user feedback on installed builds, including real sensors, login startup, two-device sync and target WebViews. No interactive native acceptance was performed.
