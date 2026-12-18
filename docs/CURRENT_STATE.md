# Current development state

## Source handoff · 2026-12-18

[Source and tests at `31f9d9e`](https://github.com/ArchLinuxStudio/btc-price-monitor/commit/31f9d9ed590bb3c3e43c21a4ad1f9eddad08f5ff) target **1.7.0** on `main`. This handoff covers a source update and a local Windows preview. No version bump, tag or GitHub Release was requested. See the [user guide](../README.md) for setup and [release procedure](RELEASE.md) for a future distribution build.

| Area | Behavior and upgrade notes |
| --- | --- |
| Windows login startup | For a custom installation outside Program Files, NSIS installs a protected copy for the elevated login task. The same switch manages the task from either launch location. [Windows troubleshooting](KNOWN_ISSUES.md#login-autostart-registration-and-runtime-acceptance) |
| GitHub CLI on Windows | The app can discover a signed `gh.exe` on the local PATH and verify a protected copy. Use the same Windows account for CLI login and the monitor. [CLI discovery](KNOWN_ISSUES.md#github-cli-in-a-custom-windows-directory) |
| Drawing sync | A clean device pulls first. The latest edit or deletion wins for each exchange and product, even after offline changes. Upgrade all devices before editing. The first upload writes v2, which older builds cannot read. [Migration and tie handling](DECISIONS.md#personal-github-backup-of-chart-drawings-2026-12-02) |
| Bitget forex CFDs | Search for 外汇, Bitget or a pair such as `EURUSD`. The monitor and chart use the bid in the pair's quote currency. The monitor compares it with the same market's UTC day open. [Coverage and limitations](MARKET_DATA.md#bitget-forex-cfds) |

## Verification

- On 2026-12-18, `npm.cmd run check` passed both strict TypeScript checks, 445 tests and the frontend build. Rust formatting, locked check and Clippy with warnings denied passed. The locked Rust suite passed 44 tests and skipped two opt-in checks for live CLI authentication and hardware sampling.
- Windows PowerShell checks passed for custom paths, task ownership and readback, 20 simulated cleanup cases, and CLI path and publisher verification. No live scheduled task was changed.
- On 2026-12-16, a separate read-only check verified the authenticated CLI account and repository metadata. Mock sync covered first download, edits, deletions, retries and reconnects. In 1,000 simulated three-device scenarios, all six upload orders converged without a second-pass upload. No live drawing file was read or written.
- On the test network, 36 consecutive anonymous Bitget polls succeeded over about three minutes on 2026-12-16. The feed returned 62 eligible bids. Only 59 had same-day changes because three quotes were still from the previous day. Checks covered EUR/USD pagination and refresh at all five intervals, a weekend boundary and daily/hourly candles for 11 pairs. Availability depends on the network and provider policy.

## Local Windows preview

The unsigned x64 NSIS installer is `artifacts/Crypto.Top_1.7.0_bitget-forex_x64-setup.exe`. It includes all four changes above. The installer and digest file are local build outputs. The build passed static checks of the installer CRC, executable, manifest, embedded frontend, CSP and native resources. The SHA-256 digest matched its sidecar again on 2026-12-18.

```text
123f229f4977dad68dbe6fb198f33d4056457d2d7e932490946bae12f2ffba8e
```

Exit from the tray before reinstalling. Choose **Add/Reinstall components** for a same-version installation. Neither the installer nor the installed application was launched for testing. [Remaining acceptance checks](TODO.md) cover login on a custom installation, two-device sync, WebView connectivity and other platform-specific behavior.
