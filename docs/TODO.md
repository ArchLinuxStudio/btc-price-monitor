# Remaining Work

This is an executable backlog, not authorization to start work. A future agent must still follow the user's requested scope.

Use non-disruptive automated checks. Leave installation, desktop interaction and live configuration changes to the user unless explicitly requested. Record native acceptance separately from automated results.

## P0 — Blocking

None. Current implementation, package delivery and verification state are recorded in `CURRENT_STATE.md`.

## P2 — Release quality and cross-platform confidence

- [ ] Collect user-performed system-status/temperature acceptance using the Windows build in [the current handoff](CURRENT_STATE.md).
  - Check CPU and GPU fan RPM on the third row after normal elevated startup. On the Gigabyte Z790 D DDR4, compare the provisional CPU mapping with the firmware's CPU_FAN speed at similar load. Check that the higher of the GPU fan readings is displayed and a reported stop shows `0 RPM`.
  - CPU temperature was confirmed working by the user on 2026-11-14. Verify upload appears before download with matching typography/alignment, the installer handles PawnIO, double-click startup requests administrator access, enabled login startup retains that access, and unsupported DIMM temperature stays honest. The `44px` footer is unchanged. DIMM temperature requires actual sensor/chipset support. Automated checks are in `CURRENT_STATE.md`; no agent-driven driver installation, task registration or desktop automation. Linux/macOS runtime acceptance remains target-dependent.

- [ ] Collect user-performed settings and elevated login-autostart acceptance using the same Windows build.
  - Where the system proxy starts after the monitor, confirm that prices and UTC changes recover without restarting the app at the next normal login.
  - Verify tray “设置” opens one reusable window, closing hides it, and the switch enables/disables launch on the next user login. On Windows, reinstall to a custom path outside Program Files, enable startup, then confirm the switch still reads correctly after the next login. macOS 12/Linux acceptance requires a suitable target package. Do not launch/install or change this machine's autostart settings on the user's behalf without an explicit request.

- [ ] Collect user-performed Windows acceptance of monitor and game behavior.
  - Compare the independent US session light with the scheduled New York session. When closed, check the reason over the dot and label and on Tab navigation. Verify that clicking or dragging elsewhere in the title bar leaves the hint hidden and that usable closing prices still count toward LIVE.
  - During a US regular session, check the two Eastmoney rows from a 道指 search, including their delayed labels and transition from the previous close. Allow for feed latency and the UTC daily-open convention.
  - Check **设置 → 游戏兼容** with a running game. Confirm that inspection preserves the current profile. If the user chooses to enable layered DXGI for a compatible game, verify restart behavior and restoration after closing the game. Leave working games unchanged.
  - In a borderless game that reorders itself above the monitor, verify that recovery preserves keyboard focus. Check that a game on a different screen leaves the monitor alone.
  - On login, verify that the saved list and footer fit the screen. Check addition, empty-list persistence, flags and separate price/change columns. After a manual resize, open the manager and search for a listing. Verify that the window keeps its height until returning to quotes.
  - Check the section menu and inline Chinese input in WebView2. Move a section title between two of its own quotes, drop a quote into a folded section and relaunch with all groups folded. Confirm window height and saved order at the display's usual scaling.
  - Search for 外汇, check Bitget pair prices and the available candle intervals on the target network, then verify that the watchlist retains the quote currency after restart. Check the transition between 休市 and active quotes with a mixed watchlist around a real reopening.

- [ ] Collect user-performed Windows chart acceptance using the same build.
  - Zoom and pan into history, then switch symbols and reopen the chart. Check that the interval, horizontal zoom and time carry over where history permits. Change from daily to one minute and check the newest candle at the same zoom. Selecting the active interval again should leave the view in place.
  - Open symbol details from the toolbar and the right rail. Check the description and available market cap after a symbol change. Enter replay and confirm that current statistics disappear.
  - Open the chart from a secondary-screen monitor. Check its primary-screen placement, native window controls, right-side data window and object tree, interval and date-range selection, price-axis dragging and timezone clock.
  - Use Alt+J to locate a breakout, start replay at that result and step back. Check pinned labels and the single-bar data window at the usual desktop scale.
  - Pin a price profile and key levels, then rewind in replay. Check that no later candles contribute to either panel. In practice mode, verify protective stops, report navigation and clearing the session on exit.
  - In WebView2, check separate dark and light appearance templates. Try Cancel and Apply, reopen the chart and compare the saved PNG and pasted image with the preview. Confirm drawing and legend switches work and the chart stays usable if clipboard access is denied.
  - Check history import under the same OS account. Reopen an older range after restarting, switch instruments while a request is pending and verify that quotes stay on the pinned venue after a network interruption.
  - Check F11 from a restored and a maximized chart. Press Escape to leave fullscreen, then close and reopen the chart. Confirm the normal maximized opening and that pressing F11 while editing preserves the draft.
  - At the display's normal scaling, check the price and time labels while zooming. Place a drawing, move it across a gap, then undo and redo the move.
  - Check Shift while placing and adjusting a ray, selection highlighting across overlapping lines and Chinese text composition in WebView2. Confirm that a note stays with its market after closing and reopening the chart. Compare its time and price near the plot edge through zoom and an hourly to daily round trip.
  - Check the four drawing menus at normal display scaling. Place a fixed cross with Alt+C, drag a triangle corner and verify that a three-point Fibonacci extension stays anchored after a period change. Try both single-axis measurements, then switch periods with a Fibonacci time zone and a trend-based time projection visible.
  - Check hover hints and keyboard focus on the left rail. Lock one drawing, toggle the all-drawings lock on and off, then drag the locked drawing to pan the chart and cancel a deletion.
  - Draw two consecutive brush strokes, undo one and press Escape. Check highlighter transparency over candles, a circle's radius, an angled ellipse and a curve after changing intervals.
  - Pan left to expose space after the latest candle. Check projected timestamps, the live title and the latest candle in the legend. Draw a line into that space, move its endpoint, reopen the chart and pan back to verify the saved position.
  - Apply the Vegas template, save a custom combination and reopen it. In replay, compare the title, data window and indicator readings with the last revealed candle. Exit and check that live prices resume.
  - On OKX NVDA, jump to an earlier year and compare both sides of the listing boundary. Verify that reference prices are marked, their volume is blank and disabling completion restores trade-only history.
  - If the user opts into live GitHub sync, check that a signed GitHub CLI on the local PATH outside Program Files is detected. Verify the first download on a second upgraded device and edit or delete a drawing while one device is offline. Confirm that both devices converge on the latest edit after reconnecting. Automated acceptance uses mock GitHub responses.

- [ ] Collect user-performed runtime acceptance on supported macOS and Linux environments using a build that contains the features under test.
  - Record the platform and package for macOS arm64/x64 as available and a mainstream Linux desktop with Wayland. Confirm macOS 12.0 deployment metadata and exercise the ES2025 build on macOS 12.x.
  - Check startup, tray actions, the About repository link, window visibility, close-to-hide, maximization and topmost interaction. Verify keyboard and mouse row activation, saved order, screen-bounded height, fixed 211 logical pixel width, `211/208` scale, overflow and unchanged height in management.
  - Exercise catalog refresh, WebSocket and REST recovery, Bitget forex, delayed DJIA and DIA, distinct USD and USDT listings, pinned-source history, volume and UTC rollover.
  - Check wheel, trackpad and keyboard zoom, drag and reset, price markers, history prefetch and cancellation, OKX reference labels, drawings, templates, date navigation, replay, PNG download and clipboard support.

- [ ] Add signing/notarization before broad end-user distribution.
  - Done when Windows artifacts are signed and macOS artifacts use Developer ID plus notarization, with secrets stored only in protected CI configuration.

- [ ] Harden version consistency checks in the release workflow.
  - Done when the tag is checked against `package.json`, both root entries in `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`, with a regression test or demonstrated failing mismatch.

- [ ] Add an ordinary main/PR quality workflow or extend CI coverage.
  - Done when non-tag changes run the full TypeScript/frontend tests and Rust fmt/test/check/clippy set without publishing artifacts or Releases. Include the deprecated checkout, setup-dotnet and setup-node action runtimes recorded in `KNOWN_ISSUES.md` in the scoped CI upgrade, and verify the release matrix afterward.

## P3 — Known technical debt

- [ ] Remove or deliberately restore the unused `minimize_window` IPC command.
  - Done when `src-tauri/src/lib.rs`, `src-tauri/build.rs`, permissions, architecture docs, and tests agree on the reduced command surface; closing must still hide to tray.

## Optional / Revisit only with a product request

- [ ] Add a sanitized real sparse-market Bitstamp OHLC fixture if provider behavior is being changed or investigated.
  - Done when the fixture demonstrates empty/zero-volume versus first-trade buckets and locks the intended UTC-open result without permitting cross-source substitution.

- [ ] Expand custom-product backup coverage for Kraken or Bitfinex using an official, exact instrument directory through the native market engine.
  - This item applies only to real-USD crypto spot coverage; it is not permission to mix stock-related perpetual semantics into those providers.
  - Done when no pair is guessed, true-USD semantics and licenses are verified, CSP stays narrow, and mapping/failover/UTC tests cover aliases and missing products.

- [ ] Expand exact-source chart history beyond Coinbase, Bybit, Gate, OKX, Bitget and Eastmoney only if requested.
  - Done when each added Kraken/Bitstamp/Bitfinex route uses the exact currently displayed product/source, current official history semantics, a narrowly allowlisted native boundary, and parser/abort/CSP tests; no cross-source fallback or synthetic candle is permitted.

Settings, opt-in autostart, system status and temperature collection are implemented; only the explicit acceptance items above remain. Do not add alerts, auto-update, or unrelated features merely because they are absent.
