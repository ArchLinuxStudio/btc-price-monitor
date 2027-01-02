import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createUsSessionIndicator } from "../src/monitor-status.ts";
import { renderFeedIndicator } from "../src/monitor-quotes.ts";

interface TauriConfig {
  version: string;
  bundle: {
    licenseFile: string;
  };
  app: {
    windows: Array<{
      label: string;
      title: string;
      url?: string;
      width: number;
      minWidth: number;
      maxWidth?: number;
      height: number;
      minHeight: number;
      maxHeight?: number;
      dragDropEnabled?: boolean;
      resizable: boolean;
      minimizable?: boolean;
      maximizable: boolean;
      closable?: boolean;
      maximized?: boolean;
      fullscreen: boolean;
      decorations: boolean;
      alwaysOnTop: boolean;
      skipTaskbar: boolean;
      visibleOnAllWorkspaces?: boolean;
      shadow?: boolean;
      center?: boolean;
      visible?: boolean;
      focus?: boolean;
    }>;
    security: {
      capabilities: string[];
      csp: {
        "connect-src": string[];
      };
    };
  };
}

interface TypeScriptConfig {
  compilerOptions: {
    target: string;
    module: string;
    lib: string[];
  };
}

interface MacOSTauriConfig {
  bundle: {
    macOS: {
      minimumSystemVersion: string;
    };
  };
}

function readProjectFile(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../${relativePath}`, import.meta.url)), "utf8");
}

function readSources(...paths: string[]): string {
  return paths.map(readProjectFile).join("\n");
}

const monitorSources = readSources(
  "src/main.ts", "src/monitor-elements.ts", "src/monitor-window.ts", "src/monitor-status.ts",
  "src/monitor-quotes.ts", "src/monitor-manager.ts", "src/monitor-catalog.ts", "src/monitor-interactions.ts",
);
const chartSources = readSources(
  "src/chart.ts", "src/chart-window.ts", "src/chart-elements.ts", "src/chart-instrument.ts",
  "src/chart-renderer.ts", "src/chart-input.ts",
);
const nativeWindowSources = readSources(
  "src-tauri/src/lib.rs", "src-tauri/src/monitor_window.rs", "src-tauri/src/monitor_window/layout.rs",
  "src-tauri/src/chart_window.rs", "src-tauri/src/tray.rs",
);

function windowPixels(cssPixels: number): number {
  return Math.ceil(cssPixels * 211 / 208);
}

test("window entry points have acyclic runtime imports and keep background work independent of chart UI", () => {
  const dependencies = new Map<string, Set<string>>();

  function reachable(name: string, path: string[] = []): Set<string> {
    const cached = dependencies.get(name);
    if (cached) return cached;
    assert.ok(!path.includes(name), [...path, name].join(" -> "));
    const source = ts.createSourceFile(name, readProjectFile(`src/${name}.ts`), ts.ScriptTarget.ES2025);
    const result = new Set<string>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      // With verbatimModuleSyntax, only whole type declarations remove the dependency.
      if (ts.isImportDeclaration(statement) ? statement.importClause?.isTypeOnly : statement.isTypeOnly) continue;
      const specifier = statement.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) continue;
      const local = /^\.\/(.+)\.js$/.exec(specifier.text);
      if (!local) continue;
      result.add(local[1]);
      for (const child of reachable(local[1], [...path, name])) result.add(child);
    }
    dependencies.set(name, result);
    return result;
  }

  for (const entry of ["main", "chart", "settings", "about"]) reachable(entry);
  for (const name of ["drawing-sync-worker", "price-feed", "candle-history", "chart-input", "chart-navigation"]) {
    for (const ui of ["chart-canvas", "chart-drawing-controller", "chart-renderer", "monitor-elements"]) {
      assert.ok(!reachable(name).has(ui), `${name} loads ${ui}`);
    }
  }
  assert.ok(!reachable("chart-navigation").has("candle-requests"));
  assert.ok(!reachable("chart-drawing-geometry").has("chart-drawing-store"));
});

test("all four windows use the same scale as the 211-pixel monitor", () => {
  const rust = nativeWindowSources;
  assert.match(rust, /for window in app\.webview_windows\(\)\.values\(\) \{\s*window\.set_zoom\(UI_SCALE\)\?/);
  assert.match(rust, /logical_available_height\(\s*work_area\.position\.y,[\s\S]*?monitor\.scale_factor\(\) \* UI_SCALE/);
  assert.equal(windowPixels(208), 211);
});

test("uses the ES2025 language baseline and requires macOS 12 or later", () => {
  const typescriptConfig = JSON.parse(readProjectFile("tsconfig.json")) as TypeScriptConfig;
  const macOSConfig = JSON.parse(
    readProjectFile("src-tauri/tauri.macos.conf.json"),
  ) as MacOSTauriConfig;

  assert.equal(typescriptConfig.compilerOptions.target, "ES2025");
  assert.equal(typescriptConfig.compilerOptions.module, "ES2022");
  assert.deepEqual(typescriptConfig.compilerOptions.lib, ["ES2025", "DOM", "DOM.Iterable"]);
  assert.equal(macOSConfig.bundle.macOS.minimumSystemVersion, "12.0");
});

test("blocks a release when either macOS bundle misses the 12.0 deployment floor", () => {
  const workflow = readProjectFile(".github/workflows/build-desktop.yml");

  assert.match(workflow, /name: Verify macOS 12 deployment floor/);
  assert.match(workflow, /if: startsWith\(matrix\.platform, 'macos-'\)/);
  assert.match(workflow, /dmg_files=\("\$\{dmg_root\}"\/\*\.dmg\)/);
  assert.match(workflow, /printf 'Y\\n' \|[\s\S]*?PAGER=cat hdiutil attach -readonly -nobrowse/);
  assert.match(workflow, /trap cleanup EXIT/);
  assert.match(workflow, /status=\$\?/);
  assert.match(workflow, /hdiutil detach -force/);
  assert.match(workflow, /exit "\$\{status\}"/);
  assert.match(workflow, /Print :LSMinimumSystemVersion/);
  assert.match(workflow, /Print :CFBundleExecutable/);
  assert.match(workflow, /sort -u/);
  assert.match(workflow, /minimum_system_version[\s\S]*?!= "12\.0"/);
  assert.match(workflow, /otool -l/);
  assert.match(workflow, /LC_BUILD_VERSION/);
  assert.match(workflow, /LC_VERSION_MIN_MACOSX/);
  assert.match(workflow, /deployment_target[\s\S]*?!= "12\.0"/);
});

test("only the compact Windows monitor gets native topmost recovery without focus or visibility changes", () => {
  const { app } = JSON.parse(readProjectFile("src-tauri/tauri.conf.json")) as TauriConfig;
  const monitor = app.windows.find(({ label }) => label === "main")!;
  assert.equal(monitor.alwaysOnTop, true);
  assert.equal(monitor.skipTaskbar, true);
  assert.equal(app.windows.find(({ label }) => label === "chart")?.alwaysOnTop, false);
  const host = readProjectFile("src-tauri/src/monitor_window.rs");
  assert.match(host, /#\[cfg\(windows\)\]\s+mod topmost;/);
  assert.match(host, /#\[cfg\(windows\)\]\s+ensure_topmost_watch\(window\);/);
  assert.match(host, /window\.label\(\) != MAIN_WINDOW_LABEL/);
  assert.match(host, /topmost::start\(hwnd\)/);
  const native = readProjectFile("src-tauri/src/monitor_window/topmost.rs");
  assert.match(native, /SetTimer\(Some\(main\),/);
  assert.match(native, /SetWindowPos\(main, Some\(after\)/);
  assert.doesNotMatch(native, /SetForegroundWindow|SetActiveWindow|SetFocus|ShowWindow|SWP_SHOWWINDOW/);
  assert.match(monitorSources, /tauriInvoke\("ensure_always_on_top"\);\s*\}, 10_000\)/);
});

test("keeps native title and tray tooltips disabled", () => {
  const html = readProjectFile("src/index.html");
  const aboutHtml = readProjectFile("src/about.html");
  const chartHtml = readProjectFile("src/chart.html");
  const typescript = monitorSources;
  const productIcons = readProjectFile("src/product-icons.ts");
  const chartTypescript = chartSources;
  const rust = nativeWindowSources;

  assert.doesNotMatch(html, /\btitle\s*=/i);
  assert.doesNotMatch(aboutHtml, /\btitle\s*=/i);
  assert.doesNotMatch(chartHtml, /\btitle\s*=/i);
  assert.doesNotMatch(typescript, /(?:\.title\s*=|(?:set|remove)Attribute\(\s*["']title["'])/);
  assert.doesNotMatch(productIcons, /(?:\.title\s*=|(?:set|remove)Attribute\(\s*["']title["'])/);
  assert.doesNotMatch(chartTypescript, /(?:\.title\s*=|(?:set|remove)Attribute\(\s*["']title["'])/);
  assert.doesNotMatch(rust, /\.tooltip\s*\(/);
});

test("provides a shared hover and keyboard hint only for the left chart rail", () => {
  const html = readProjectFile("src/chart.html");
  const hints = readProjectFile("src/chart-tool-hints.ts");
  const css = readProjectFile("src/chart-toolbar.css");
  assert.match(html, /id="chart-tool-hint" role="tooltip" hidden/);
  assert.match(chartSources, /bindChartToolHints\(\)/);
  assert.match(hints, /"\.chart-tool-rail"/);
  assert.match(hints, /rail\.querySelectorAll\("button"\)/);
  assert.match(hints, /dataset\.currentTool \?\? button\.dataset\.drawingTool/);
  assert.match(hints, /setAttribute\("aria-describedby", hint\.id\)/);
  assert.match(hints, /event\.pointerType === "touch"/);
  for (const event of ["pointerenter", "pointerleave", "focus", "blur", "scroll", "visibilitychange"]) {
    assert.ok(hints.includes('addEventListener("' + event + '"'), event);
  }
  assert.match(hints, /"Escape"[\s\S]*?event\.stopPropagation\(\)/);
  assert.match(css, /#chart-tool-hint\s*\{[^}]*position:\s*fixed[^}]*pointer-events:\s*none/);
  assert.doesNotMatch(hints, /\.innerHTML\s*=|\.title\s*=|setAttribute\("title"/);
});

test("chart-wide and individual drawing locks have separate controls and guarded removal", () => {
  const html = readProjectFile("src/chart.html");
  const sidebar = readProjectFile("src/chart-sidebar.ts");
  const rail = html.match(/<nav class="chart-tool-rail"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
  assert.match(rail, /id="lock-all-drawings"[^>]*aria-pressed="false"[\s\S]*?id="delete-drawing"/);
  assert.match(html, /id="lock-selected-drawing"[^>]*aria-pressed="false"[^>]*hidden/);
  assert.match(html, /id="locked-delete-overlay" hidden>[\s\S]*?role="alertdialog" aria-modal="true"[\s\S]*?id="locked-delete-cancel"[\s\S]*?id="locked-delete-confirm"/);
  assert.match(sidebar, /controller\.toggleDrawingLock\(drawing\)/);
  assert.match(sidebar, /lock\.disabled = !editable \|\| allLocked/);
});

test("title bar keeps the local clock and weekday separate from feed status and UTC change", () => {
  const html = readProjectFile("src/index.html");
  const css = readProjectFile("src/styles.css");
  const main = monitorSources;
  const titlebar = html.match(/<header class="titlebar">[\s\S]*?<\/header>/)?.[0];
  assert.ok(titlebar);
  assert.match(titlebar, /id="status-text"[^>]*role="status"[\s\S]*?<time [^>]*id="watchlist-clock"[^>]*aria-live="off"[\s\S]*?<time [^>]*id="watchlist-date"[\s\S]*?Δ UTC\+0/);
  assert.doesNotMatch(titlebar, /market-label|source-label|watchlist-count/);
  assert.match(css, /\.watchlist-clock\s*\{[^}]*font-variant-numeric: tabular-nums/);
  assert.doesNotMatch(css, /\.is-empty\s+\.watchlist-clock/);
  assert.match(main, /now\.toTimeString\(\)\.slice\(0, 8\)/);
  assert.match(main, /"日一二三四五六"\[now\.getDay\(\)\]/);
  assert.ok(main.includes('`${month}/${day}/周${weekday}`'));
  assert.match(main, /setTimeout\(tickWatchlistClock, 1_000 - now\.getMilliseconds\(\)\)/);
  assert.match(main, /addEventListener\("visibilitychange", tickWatchlistClock\)/);
});

test("only the monitor can read the US session and its lamp stays outside the drag region", () => {
  const html = readProjectFile("src/index.html");
  const css = readProjectFile("src/styles.css");
  assert.match(html, /id="update-time"[^]*?<\/div>\s*<span id="us-session" role="img" tabindex="0"[^>]*>—<\/span>/);
  assert.match(html, /id="us-session-hint" role="tooltip" hidden/);
  assert.match(css, /#us-session\s*\{[^}]*place-self: center[^}]*white-space: nowrap[^}]*-webkit-app-region: no-drag/);
  assert.match(css, /#us-session-hint\s*\{[^}]*position: absolute[^}]*pointer-events: none/);
  assert.match(readProjectFile("src-tauri/build.rs"), /"get_us_stock_session"/);
  assert.match(readProjectFile("src-tauri/src/lib.rs"), /market::get_us_stock_session,/);
  assert.match(readProjectFile("src-tauri/src/market.rs"),
    /fn get_us_stock_session\([^)]*window: WebviewWindow[^)]*\)[^{]*\{\s*if window.label\(\) != crate::MAIN_WINDOW_LABEL/);
  assert.match(readProjectFile("src-tauri/capabilities/main.json"), /"allow-get-us-stock-session"/);
  for (const other of ["chart", "about", "settings"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${other}.json`), /us-stock-session/);
  }
});

test("the LIVE lamp reports data availability independently of the US trading session", async t => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  const liveDot = { className: "" };
  const statusText = { textContent: "", setAttribute(name: string, value: string) {
    assert.equal(name, "aria-label");
    assert.doesNotMatch(value, /休市|开市|开盘|延时/);
  } };
  const elements = {
    liveDot: liveDot as HTMLSpanElement, statusText: statusText as HTMLSpanElement,
  };
  const light = Object.assign(new EventTarget(), {
    ownerDocument: new EventTarget(), dataset: { state: "" }, textContent: "", setAttribute() {},
  });
  const hint = { textContent: "", hidden: true };
  const indicator = createUsSessionIndicator({
    usSession: light as unknown as HTMLSpanElement, usSessionHint: hint as HTMLSpanElement,
  }, async () => ({ start: now, end: now + 1_000, reason: now === 1_000 ? "周末休市" : null }));
  for (const session of ["休市", "开市"]) {
    await indicator.refresh(now);
    light.dispatchEvent(new Event("pointerenter"));
    for (const [feed, available, total, label, style] of [
      ["live", 2, 2, "LIVE", "is-live"],
      ["closed", 2, 2, "LIVE", "is-live"],
      ["partial", 1, 2, "PART", "is-partial"],
      ["reconnecting", 1, 2, "PART", "is-partial"],
      ["reconnecting", 0, 2, "RETRY", "is-reconnecting"],
      ["connecting", 0, 2, "LINK", "is-connecting"],
      ["offline", 0, 2, "OFF", "is-offline"],
      ["offline", 0, 0, "自选行情", ""],
    ] as const) {
      renderFeedIndicator(elements, feed, available, total);
      assert.equal(statusText.textContent, label);
      assert.equal(liveDot.className, ("live-dot " + style).trim());
      assert.equal(light.textContent, session);
      assert.equal(hint.hidden, session === "开市");
    }
    now += 1_000;
  }
});

test("US lamp caches only the current session, explaining closures on hover and keyboard focus", async t => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  const ownerDocument = new EventTarget();
  const light = Object.assign(new EventTarget(), {
    ownerDocument, dataset: { state: "" }, label: "", textContent: "",
    setAttribute(key: string, text: string) {
      assert.equal(key, "aria-label");
      this.label = text;
    },
  });
  const hint = { textContent: "", hidden: true };
  const responses = [
    { start: 0, end: 2_000, reason: "元旦休市" },
    { start: 2_000, end: 3_000, reason: null },
    { start: 3_000, end: 4_000, reason: "提前收盘" },
    { start: 0, end: 2_000, reason: null },
    { start: 0, end: 2_000, reason: "周末休市" },
  ];
  const indicator = createUsSessionIndicator({
    usSession: light as unknown as HTMLSpanElement, usSessionHint: hint as HTMLSpanElement,
  }, async () => responses.shift());
  await indicator.refresh(now);
  await indicator.refresh(now);
  assert.equal(responses.length, 4);
  assert.equal(light.dataset.state, "closed");
  assert.ok(hint.hidden);
  light.dispatchEvent(new Event("pointerenter"));
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, "元旦休市");
  light.dispatchEvent(new Event("pointerleave"));
  assert.ok(hint.hidden);
  light.dispatchEvent(new Event("focus"));
  assert.ok(hint.hidden);
  light.dispatchEvent(Object.assign(new Event("keyup"), { key: "Tab", shiftKey: true }));
  assert.equal(hint.hidden, false);
  now = 2_000;
  await indicator.refresh(now);
  assert.equal(light.dataset.state, "open");
  assert.match(light.label, /美股.*已开盘/);
  assert.ok(hint.hidden);
  assert.equal(hint.textContent, "");
  now = 3_000;
  await indicator.refresh(now);
  assert.equal(hint.textContent, "提前收盘");
  assert.equal(hint.hidden, false);
  ownerDocument.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.ok(hint.hidden);
  now = 4_000;
  await indicator.refresh(now);
  assert.equal(light.dataset.state, "unknown");
  assert.equal(light.textContent, "—");
  assert.match(light.label, /美股.*暂不可用/);
  assert.equal(hint.textContent, "");
  now = 1_500;
  await indicator.refresh(now);
  assert.equal(light.dataset.state, "closed");
  assert.match(light.label, /美股.*周末/);
  assert.equal(hint.textContent, "周末休市");
});

test("title-bar activation, dragging and a late session reply cannot open the US hint", async t => {
  t.mock.method(Date, "now", () => 1_000);
  const ownerDocument = Object.assign(new EventTarget(), { defaultView: new EventTarget() });
  const light = Object.assign(new EventTarget(), {
    ownerDocument, dataset: { state: "" }, textContent: "", setAttribute() {},
  });
  const hint = { textContent: "", hidden: true };
  const indicator = createUsSessionIndicator({
    usSession: light as unknown as HTMLSpanElement, usSessionHint: hint as HTMLSpanElement,
  }, async () => ({ start: 0, end: 2_000, reason: "周末休市" }));
  const enter = (buttons = 0, pointerType = "mouse") =>
    light.dispatchEvent(Object.assign(new Event("pointerenter"), { buttons, pointerType }));
  const activateTitle = () => {
    ownerDocument.dispatchEvent(new Event("pointerdown"));
    light.dispatchEvent(new Event("focus"));
  };

  const pending = indicator.refresh(1_000);
  enter();
  activateTitle();
  await pending;
  assert.ok(hint.hidden);
  enter(1);
  assert.ok(hint.hidden);
  enter(0, "touch");
  assert.ok(hint.hidden);
  enter();
  assert.equal(hint.hidden, false);
  activateTitle();
  assert.ok(hint.hidden);
  light.dispatchEvent(Object.assign(new Event("keyup"), { key: "Tab", altKey: true }));
  assert.ok(hint.hidden);
  light.dispatchEvent(Object.assign(new Event("keyup"), { key: "Tab" }));
  assert.equal(hint.hidden, false);
  ownerDocument.dispatchEvent(new Event("pointermove"));
  assert.ok(hint.hidden);
  enter();
  ownerDocument.defaultView.dispatchEvent(new Event("blur"));
  light.dispatchEvent(new Event("focus"));
  assert.ok(hint.hidden);
});

test("uses editable section headers in the existing compact watchlist", () => {
  const html = readProjectFile("src/index.html");
  const css = readProjectFile("src/styles.css");
  const main = monitorSources;
  const view = readProjectFile("src/watchlist-section-view.ts");
  const menu = readProjectFile("src/quote-flag-menu.ts");
  assert.match(html, /id="quotes"[\s\S]*?id="empty-watchlist"[\s\S]*?<\/section>/);
  assert.match(html, /id="watch-section-template"[\s\S]*?class="watch-section"[^>]+draggable="true"/);
  assert.match(css, /\.watch-section,\s*\.manager-section\s*\{[^}]*height: 24px;/);
  for (const action of ["add-section", "add-symbol", "rename", "delete-section"]) {
    assert.ok(html.includes('data-action="' + action + '"'));
    assert.ok(menu.includes('"' + action + '"'));
  }
  assert.match(main, /addEventListener\("dblclick"[\s\S]*?renameSection\(key\)/);
  assert.match(main, /insertWatchProduct\(watchRows, key, additionAnchor\)/);
  assert.match(main, /moveWatchRow\(watchRows, movingKey, targetKey, placeAfter\)/);
  assert.match(main, /stepWatchRow\(watchRows, key,/);
  assert.match(main, /confirmClear\.addEventListener[\s\S]*?watchRows = \[\];[\s\S]*?updateSelection\(\[\]\)/);
  assert.match(view, /input\.addEventListener\("blur"[\s\S]*?event\.isComposing[\s\S]*?event\.key === "Enter" \|\| event\.key === "Escape"/);
  assert.match(view, /\.textContent = section\.name/);
  assert.doesNotMatch(view + menu, /\.innerHTML\s*=|\.title\s*=/);
});

test("opening management changes mode once and search results scroll in the existing window", () => {
  const main = monitorSources;
  const css = readProjectFile("src/styles.css");
  const rust = nativeWindowSources;
  const renderManager = main.match(/function renderManager\(\)[\s\S]*?\r?\n}/)?.[0];
  assert.ok(renderManager);
  assert.doesNotMatch(renderManager, /setMonitorLayout|resize_monitor_height/);
  assert.doesNotMatch(main, /nativeManagementItemLimit|itemCount/);
  assert.match(main, /function openManager\(\)[\s\S]*?managementOpen = true;\s*setMonitorLayout\(\);/);
  assert.match(main, /function closeManager\([\s\S]*?managementOpen = false;[\s\S]*?setMonitorLayout\(\);/);
  assert.match(main, /if \(!managementOpen\) setMonitorLayout\(\);/);
  assert.match(css, /\.monitor\.is-managing\s*\{[^}]*grid-template-rows: 24px minmax\(0, 1fr\)/);
  assert.match(css, /\.manager-list\s*\{[^}]*overflow-y: auto/);
  assert.doesNotMatch(rust, /MONITOR_MANAGEMENT_MAX_HEIGHT|management_height\(|item_count/);
  assert.match(rust, /if let Some\(height\) = next\.layout_height\([\s\S]*?\) \{\s*set_monitor_size\(&window, height\)\?;/);
});

test("exposes screen-bounded vertical quote resizing", () => {
  const html = readProjectFile("src/index.html");
  const css = readProjectFile("src/styles.css");
  const typescript = monitorSources;
  const watchlist = readSources(
    "src/watchlist.ts", "src/product-model.ts", "src/product-listings.ts", "src/market-directory.ts",
    "src/product-search.ts",
  );
  const rust = nativeWindowSources;
  const windowPermission = readProjectFile("src-tauri/permissions/window-controls.toml");
  const mainCapability = readProjectFile("src-tauri/capabilities/main.json");
  const tauriConfig = JSON.parse(readProjectFile("src-tauri/tauri.conf.json")) as TauriConfig;
  const windowConfig = tauriConfig.app.windows.find(({ label }) => label === "main");

  assert.ok(windowConfig);

  assert.match(html, /id="watchlist-button"/);
  assert.match(html, /id="watchlist-manager"/);
  assert.match(html, /id="coin-search"[\s\S]*?type="search"/);
  assert.match(html, /placeholder="搜索交易对、外汇、指数或 ETF"/);
  assert.match(html, /aria-label="搜索交易对、外汇、指数、ETF、名称或交易所，[^"]*EUR\/USD、Bitget、道指、DIA/);
  assert.match(html, /id="quote-row-template"/);
  assert.match(html, /id="quotes"[\s\S]*?role="list"/);
  assert.match(html, /id="reorder-instructions"/);
  assert.match(html, /单击或按回车查看 K 线/);
  assert.match(html, /id="reorder-status"[\s\S]*?aria-live="polite"[\s\S]*?aria-atomic="true"/);
  assert.match(html, /class="quote-row" role="listitem"/);
  assert.match(
    html,
    /id="resize-handle"[\s\S]*?aria-label="拖动或使用方向键调整行情窗口高度"/,
  );
  assert.doesNotMatch(html, /id="minimize-button"/);
  assert.doesNotMatch(typescript, /\.innerHTML\s*=/);
  assert.match(typescript, /feed\.setProducts\(selectedProducts\)/);
  assert.match(
    typescript,
    /const selectedIndex = selectedProducts\.findIndex[\s\S]*?renderSelectedProduct\(selectedProducts\[selectedIndex\], selectedIndex\);/,
  );
  assert.doesNotMatch(`${typescript}\n${watchlist}`, /MAX_PRODUCTS|自选已满|最多可显示/);
  assert.doesNotMatch(watchlist, /normalized\.length\s*>=/);
  assert.match(
    typescript,
    /rowCount: selectedProducts\.length \? quoteViews\.size : 1,\s*sectionCount: sectionViews\.size/,
  );
  assert.doesNotMatch(typescript, /nativeQuoteRowLimit|Math\.min\(selectedProducts\.length/);
  assert.match(
    typescript,
    /remove\.addEventListener\("click", \(\) => removeProduct\(productKey\(product\), index\)\)/,
  );
  assert.doesNotMatch(typescript, /product\.fixed|entry\.fixed|固定币种/);
  assert.match(typescript, /Math\.min\(previousIndex, buttons\.length - 1\)/);
  assert.match(html, /id="empty-watchlist"[^>]*>＋ 添加自选/);
  assert.match(typescript, /elements\.emptyWatchlist\.addEventListener\("click", openManager\)/);
  assert.match(html, /id="clear-watchlist"[\s\S]*?id="cancel-clear"[\s\S]*?id="confirm-clear"/);
  assert.match(typescript, /elements\.confirmClear\.addEventListener\("click"[\s\S]*?updateSelection\(\[\]\)/);
  assert.match(typescript, /row\.dataset\.productKey = productKey\(product\)/);
  assert.match(typescript, /const quote = product\.venueUnavailable \? null : state\.prices\[productKey\(product\)\]/);
  assert.match(typescript, /visibleSearchResults = searchProducts\(catalogListings,/);
  assert.match(typescript, /catalogListings = searchableMarketListings\(catalog, backupSourceMappings\)/);
  assert.match(html, /class="quote-venue"/);
  assert.match(css, /\.pair-suffix\s*\{\s*flex: none/);
  assert.match(typescript, /row\.draggable = true/);
  assert.match(typescript, /aria-keyshortcuts", "Enter Space Alt\+ArrowUp Alt\+ArrowDown Alt\+Enter Shift\+F10 ContextMenu"/);
  assert.match(typescript, /aria-describedby", `\$\{flagButton\.id\} reorder-instructions`/);
  assert.match(html, /id="quote-flag-menu" role="menu"[^>]*hidden/);
  assert.match(html, /class="quote-flag"[^>]*aria-pressed="false"/);
  assert.match(html, /<button class="quote-remove" type="button"[^>]*>\s*<svg [^>]*aria-hidden="true"/);
  assert.match(css, /\.quote-remove\s*\{[^}]*justify-self: end;[^}]*opacity: 0;[^}]*pointer-events: none/);
  assert.match(css, /\.quotes:not\(\.is-reordering\) \.quote-row:hover \.quote-remove,\s*\.quote-remove:focus\s*\{\s*opacity: 1;\s*pointer-events: auto;\s*\}/);
  assert.match(css, /\.quotes:not\(\.is-reordering\) \.quote-row:hover \.change,\s*\.quote-remove:focus ~ \.change\s*\{\s*opacity: 0;\s*\}/);
  assert.doesNotMatch(css, /(?:\.quote-row:hover|\.quote-remove:focus)[^{}]*\.asset(?:-icon)?\b/);
  assert.match(typescript, /querySelector\("\.quote-remove"\)!\.setAttribute\("aria-label", [^\n]*listingLabel\(product\)/);
  assert.match(typescript, /elements\.quotes\.addEventListener\("click"[\s\S]*?if \(event\.detail > 1\) return;/);
  assert.match(typescript, /const productId = row\?\.dataset\.productKey;\s*if \([^\n]*closest\("\.quote-remove"\)\) \{\s*removeProduct\(productId\);\s*return;\s*\}\s*if \(productId\) openProductChart\(productId\)/);
  assert.match(typescript, /elements\.quotes\.addEventListener\("contextmenu"[\s\S]*?event\.preventDefault\(\);[\s\S]*?flagMenu\.open\(row, point\)/);
  for (const eventName of ["dragstart", "dragover", "dragleave", "drop", "dragend"]) {
    assert.match(typescript, new RegExp(`addEventListener\\("${eventName}"`));
  }
  assert.match(typescript, /dataTransfer\.setData\("text\/plain", key\)/);
  assert.match(typescript, /event\.dataTransfer\.effectAllowed = "move"/);
  assert.match(typescript, /event\.dataTransfer\.dropEffect = "move"/);
  assert.match(typescript, /event\.altKey[\s\S]*?event\.key === "ArrowDown"[\s\S]*?event\.key === "ArrowUp"/);
  assert.match(
    typescript,
    /function openProductChart[\s\S]*?product\.venue \?\? quote\?\.marketSource \?\? null[\s\S]*?serializeChartSelection[\s\S]*?tauriInvoke\("show_chart_window"/,
  );
  assert.match(typescript, /elements\.quotes\.addEventListener\("click"[\s\S]*?openProductChart\(productId\)/);
  assert.match(typescript, /event\.key === "Enter"[\s\S]*?event\.key === " "[\s\S]*?openProductChart\(productId\)/);
  assert.match(typescript, /suppressQuoteActivation = true/);
  assert.match(
    typescript,
    /function clearQuoteDrag[\s\S]*?requestAnimationFrame[\s\S]*?suppressQuoteActivation = false/,
  );
  assert.match(typescript, /function focusWatchRow[\s\S]*?requestAnimationFrame[\s\S]*?sectionViews\.get\(key\) \?\? quoteViews\.get\(key\)\?\.row[\s\S]*?target\.focus\(/);
  assert.match(typescript, /document\.addEventListener\("drop"[\s\S]*?event\.preventDefault\(\)/);
  const reorderFunctionPattern =
    /function applyWatchRows[\s\S]*?\r?\n}\r?\n\r?\nfunction openProductChart/;
  const reorderFunction = typescript.match(reorderFunctionPattern)?.[0];
  const crlfReorderFunction = typescript
    .replace(/\r?\n/g, "\r\n")
    .match(reorderFunctionPattern)?.[0];
  assert.ok(reorderFunction);
  assert.ok(crlfReorderFunction);
  assert.match(reorderFunction, /selectedProducts = saveWatchlist\(reordered\)/);
  assert.doesNotMatch(reorderFunction, /feed\.setProducts/);
  assert.match(typescript, /isForexSearch\(query\) \? catalogListings\.length : 24/);
  assert.match(typescript, /formatQuotePrice\(quote\.price, productPriceDigits\(product\)\)/);
  assert.match(typescript, /CFD 买一/);
  assert.match(typescript, /scrollHeight > elements\.quotes\.clientHeight/);
  assert.match(typescript, /tauriInvoke\("resize_monitor_height"/);
  assert.match(typescript, /function addProduct\b[^}]+?updateSelection\([^;]+;\s*fitNextQuoteLayout\(\);/);
  assert.match(typescript, /function fitNextQuoteLayout\(\): void \{\s*fitOnNextQuoteLayout = true;/);
  assert.match(typescript, /if \(!requestedLayout\.managementOpen && fitOnNextQuoteLayout\) \{\s*requestedLayout\.fitToContents = true;\s*fitOnNextQuoteLayout = false;/);
  assert.match(css, /\.quote-row\s*\{[^}]*height: 33px;[^}]*grid-template-columns:\s*minmax\(0, 1fr\) max-content minmax\(48px, max-content\);[^}]*grid-template-rows:\s*1fr/);
  assert.match(css, /\.price\s*\{[^}]*grid-column: 2;/);
  assert.match(css, /\.quote-remove,\s*\.change\s*\{\s*grid-column: 3;\s*grid-row: 1;/);
  assert.match(css, /\.resize-handle\s*\{[\s\S]*?cursor:\s*ns-resize/);
  assert.match(css, /\.quote-row\[draggable="true"\][\s\S]*?cursor:\s*grab[\s\S]*?-webkit-app-region:\s*no-drag/);
  assert.match(css, /\.quotes\.is-reordering \.quote-row[\s\S]*?cursor:\s*grabbing/);
  assert.match(css, /\.quote-row\.is-drop-before[\s\S]*?inset 0 2px/);
  assert.match(css, /\.quote-row\.is-drop-after[\s\S]*?inset 0 -2px/);
  assert.match(css, /\.quote-row:focus-visible/);
  assert.match(
    rust,
    /quote_content_height\(row_count, section_count\)[\s\S]*?\.min\(available_height\)[\s\S]*?requested_height\.clamp\(minimum_height, maximum_height\)/,
  );
  assert.match(rust, /current_monitor\(\)[\s\S]*?work_area\(\)[\s\S]*?scale_factor\(\)/);
  assert.match(windowPermission, /"resize_monitor_height"/);
  assert.doesNotMatch(
    `${mainCapability}\n${windowPermission}`,
    /allow-(?:set-size|set-min-size|set-max-size|start-resize-dragging)|commands\.allow\s*=\s*\[\s*"\*"/,
  );
  assert.equal(windowConfig.width, windowPixels(208));
  assert.equal(windowConfig.minWidth, windowPixels(208));
  assert.equal(windowConfig.maxWidth, windowPixels(208));
  assert.equal(windowConfig.height, windowPixels(136));
  assert.equal(windowConfig.minHeight, windowPixels(92));
  assert.equal(windowConfig.maxHeight, undefined);
  assert.equal(windowConfig.dragDropEnabled, false);
  assert.equal(windowConfig.resizable, false);
  assert.equal(windowConfig.maximizable, false);
});

test("keeps system metrics in a compact main-only read boundary", () => {
  const html = readProjectFile("src/index.html");
  const css = readProjectFile("src/styles.css");
  const rust = nativeWindowSources;
  assert.match(html, /id="system-metrics"/);
  assert.match(html, /id="system-upload"[\s\S]*id="upload-rate"[\s\S]*id="system-download"[\s\S]*id="download-rate"/);
  assert.match(html, /class="system-metric-traffic"[\s\S]*id="system-memory"[\s\S]*id="system-cpu"[\s\S]*id="system-gpu"/);
  assert.match(html, /id="system-gpu"[\s\S]*id="system-cpu-fan"[\s\S]*CPU 风扇[\s\S]*id="cpu-fan-rpm"[\s\S]*id="system-gpu-fan"[\s\S]*GPU 风扇[\s\S]*id="gpu-fan-rpm"/);
  assert.match(css, /\.system-metrics\s*\{[^}]*height:\s*44px[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)[^}]*grid-template-rows:\s*repeat\(3, minmax\(0, 1fr\)\)[^}]*padding-bottom:\s*7px[^}]*font-size:\s*10px/);
  assert.match(css, /\.system-metric-label\s*\{[^}]*font-size:\s*9px/);
  for (const state of ["warning", "critical", "lost", "missing"]) {
    assert.ok(css.includes(`[data-state="${state}"]`));
  }
  assert.match(monitorSources, /element\.dataset\.state = state/);
  assert.match(css, /\.system-metric-fan\s*\{[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\)/);
  assert.match(css, /\.system-metric-traffic\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.system-metric\s*\{[^}]*grid-template-columns:\s*20px minmax\(0, 1fr\) 34px/);
  assert.match(css, /44px/);
  assert.match(rust, /const SYSTEM_METRICS_HEIGHT: u32 = 44/);
  assert.match(rust, /fn get_system_metrics[\s\S]*?window\.label\(\) != MAIN_WINDOW_LABEL[\s\S]*?metrics\.snapshot\(\)/);
  assert.match(readProjectFile("src-tauri/build.rs"), /"get_system_metrics"/);
  assert.match(readProjectFile("src-tauri/capabilities/main.json"), /"allow-get-system-metrics"/);
  for (const label of ["about", "chart", "settings"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${label}.json`), /system-metrics/);
  }
});

test("groups drawing tools behind independent line, Fibonacci, shape and measurement shortcuts", () => {
  const html = readProjectFile("src/chart.html");
  const hints = readProjectFile("src/chart-tool-hints.ts");
  const groups = [
    { name: "drawing", primary: "line", tools: ["trend", "ray", "extended", "horizontal", "horizontal-ray", "vertical", "cross-line", "channel", "pitchfork"] },
    { name: "fib", primary: "fib", tools: ["fibonacci", "fib-extension", "fib-time-zone", "trend-fib-time"] },
    { name: "shape", primary: "shape", tools: ["brush", "highlighter", "arrow-marker", "arrow", "arrow-up", "arrow-down",
      "rectangle", "rotated-rectangle", "path", "circle", "ellipse", "polyline", "triangle", "arc", "curve", "double-curve"] },
    { name: "range", primary: "range", tools: ["range", "price-range", "date-range"] },
  ];
  assert.equal(html.match(/class="rail-split"/g)?.length, groups.length);
  for (const { name, primary, tools } of groups) {
    const panelId = name + "-tool-options";
    assert.ok(hints.includes(`case "more-${name}-tools":`));
    assert.match(html, new RegExp(`id="more-${name}-tools"[^>]*aria-expanded="false"[^>]*aria-controls="${panelId}"`));
    const panel = html.split(`<div id="${panelId}"`)[1]?.split(/<\/button>\s*<\/div>/)[0] ?? "";
    assert.match(panel, /^[^>]*hidden>/);
    const choices = [...panel.matchAll(/data-drawing-tool="([^"]+)" aria-label="([^"]+)"[^>]*>\s*<svg [^>]*>.*?<\/svg><span>([^<]+)<\/span>/g)];
    assert.deepEqual(choices.map(match => match[1]), tools);
    for (const [, , label, caption] of choices) assert.equal(label, caption);
    const defaults = choices.filter(item => item[0].includes("data-default-tool"));
    if (name === "shape") {
      assert.deepEqual(defaults.map(item => item[1]), ["rectangle"]);
      assert.deepEqual([...panel.matchAll(/class="tool-popup-heading">([^<]+)/g)].map(item => item[1]), ["画笔", "箭头", "形状"]);
    } else assert.equal(defaults.length, 0);
    const initial = defaults[0] ?? choices[0];
    assert.match(html, new RegExp(`id="last-${primary}-tool"[^>]*aria-label="${initial[2]}"[^>]*aria-pressed="false"`));
  }
  assert.match(html, /data-drawing-tool="cross-line" aria-label="固定十字线" aria-keyshortcuts="Alt\+C"/);
  assert.match(html, /按 Alt\+C 在指针位置添加固定十字线/);
  assert.match(html, /使用画笔或荧光笔时，按住拖动，松开完成一笔/);
  assert.match(html, /按 Backspace 退回一点。双击终点、右击或按 Enter、Esc 完成。多段线也可点击起点闭合/);
});

test("dark chart separates the charcoal canvas from four black toolbars without changing the light theme", () => {
  const css = readProjectFile("src/chart.css");
  function palette(selector: RegExp) {
    const block = css.match(selector)?.[1] ?? "";
    return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));
  }
  const dark = palette(/:root\s*\{([^}]+)\}/);
  const light = palette(/:root\[data-theme="light"\]\s*\{([^}]+)\}/);
  for (const [key, value] of Object.entries({
    pane: "#0f0f0f", chrome: "#000000", gutter: "#222222", active: "#303030", ink: "#b8b8b8",
    "legend-bg": "rgb(15 15 15 / 50%)",
    "legend-ink": "#dbdbdb", "chart-grid": "#ffffff0e", "chart-axis-text": "#b8b8b8",
    "chart-axis-border": "transparent", "chart-crosshair": "#9c9c9c", "crosshair-tag": "#303030",
    "chart-up": "#089981", "chart-down": "#f23645", "volume-up": "#26a69a", "volume-down": "#ef5350",
  })) assert.equal(dark[key], value, key);
  for (const direction of ["up", "down"]) {
    assert.equal(dark["tag-" + direction], "var(--chart-" + direction + ")");
    assert.equal(dark["value-" + direction], "var(--chart-" + direction + ")");
    assert.equal(dark["volume-value-" + direction], "var(--volume-" + direction + ")");
    assert.equal(light["volume-value-" + direction], "var(--value-" + direction + ")");
  }
  assert.equal(light.pane, "#ffffff");
  assert.equal(light.chrome, "#fff");
  assert.equal(light["legend-bg"], "var(--pane)");
  const surfaces = readSources("src/chart.css", "src/chart-toolbar.css", "src/chart-sidebar.css");
  for (const name of [".chart-header", ".chart-tool-rail", ".chart-sidebar", ".sidebar-rail", "#chart-sidebar-panel", ".chart-footer"]) {
    assert.match(surfaces.split(name + " {")[1].split("}")[0], /background: var\(--chrome\)/, name);
  }
  for (const name of [".chart-stage", ".price-scale-controls", ".chart-state"]) {
    assert.match(css.split(name + " {")[1].split("}")[0], /background: var\(--pane\)/, name);
  }
  assert.equal(light["tag-up"], "#087f6d");
  assert.equal(light["tag-down"], "#ce3044");
  assert.equal(light["crosshair-tag"], "#434c60");
});

test("OKX TradFi reference controls and provenance are opt-out and hidden until applicable", () => {
  const html = readProjectFile("src/chart.html");
  assert.match(html, /id="toggle-reference-history"[^>]*aria-pressed="true" hidden/);
  assert.match(html, /id="reference-region" hidden/);
  assert.match(html, /id="reference-badge" hidden/);
  assert.match(readProjectFile("src/chart-toolbar.ts"), /bindVisibility\("reference-history", true\)/);
  assert.match(readProjectFile("src/chart.ts"), /setReferenceAvailable\(!!nextSelection && supportsOkxReference/);
  const renderer = readProjectFile("src/chart-renderer.ts");
  assert.match(renderer, /referenceBadge.hidden = !candle\?\.reference/);
  assert.match(renderer, /prior\?\.reference === candle\?\.reference/);
  assert.match(renderer, /"参考价回放"/);
});

test("replay, date and interval controls stay local and ship in the static chart", () => {
  const html = readProjectFile("src/chart.html");
  const build = readProjectFile("scripts/frontend.ts");
  for (const name of ["chart-replay", "chart-jump", "chart-quick-interval"]) {
    assert.ok(build.includes('"' + name + '.css"'));
    assert.ok(html.includes('href="./' + name + '.css"'));
    const source = readProjectFile("src/" + name + ".ts");
    assert.doesNotMatch(source, /\.title\s*=|\.innerHTML\s*=|invokeTauri|localStorage|fetch\(/);
  }
  assert.match(html, /id="go-to-date"[^>]*aria-keyshortcuts="Alt\+G"/);
  assert.match(html, /id="toggle-replay"[^>]*aria-controls="replay-controls"/);
  assert.match(html, /id="replay-position" type="range"[^>]*step="1"/);
  for (const id of ["replay-first", "replay-random", "replay-restart", "replay-step"]) {
    assert.ok(html.includes('id="' + id + '"'));
    assert.ok(readProjectFile("src/chart-replay.ts").includes('"#' + id + '"'));
  }
  for (const id of ["replay-play", "replay-forward", "replay-back"]) {
    assert.match(html, new RegExp('id="' + id + '"[^>]*aria-keyshortcuts='));
  }
  assert.match(readProjectFile("src/chart-toolbar.ts"), /typeInterval.id = "type-interval"/);
});

test("appearance and image export remain chart-local, with shortcuts and an alternative to the wide toolbar", () => {
  const html = readProjectFile("src/chart.html");
  const build = readProjectFile("scripts/frontend.ts");
  for (const name of ["chart-appearance", "chart-snapshot"]) {
    assert.ok(build.includes('"' + name + '.css"'));
    assert.ok(html.includes('href="./' + name + '.css"'));
  }
  assert.match(html, /id="show-chart-appearance"[^>]*aria-keyshortcuts="Alt\+O"/);
  assert.match(html, /id="show-chart-snapshot"[^>]*aria-keyshortcuts="Alt\+S"/);
  assert.match(html, /id="snapshot-menu"[^>]*aria-controls="chart-snapshot"/);
  const code = readSources("src/chart-appearance.ts", "src/chart-appearance-model.ts",
    "src/chart-snapshot.ts", "src/chart-snapshot-canvas.ts");
  assert.doesNotMatch(code, /fetch\(|invokeTauri|getDisplayMedia|\.innerHTML\s*=|\.title\s*=/);
  assert.match(code, /URL\.revokeObjectURL/);
  assert.match(code, /image\/png/);
  assert.match(readProjectFile("src/chart-renderer.ts"), /renderSnapshot\(options\.includeDrawings\)[\s\S]*?finally \{\s*drawingController\.render\(\)/);
});

test("practice is a local replay tool with only display and pause settings persisted", () => {
  const html = readProjectFile("src/chart.html");
  const build = readProjectFile("scripts/frontend.ts");
  for (const name of ["chart-practice", "chart-practice-report"]) {
    assert.ok(build.includes('"' + name + '.css"'));
    assert.ok(html.includes('href="./' + name + '.css"'));
  }
  assert.match(html, /id="sidebar-practice-toggle"[^>]*aria-keyshortcuts="Alt\+T"/);
  assert.match(html, /id="sidebar-practice" hidden/);
  for (const id of ["stop", "target", "enter", "reverse", "close", "undo", "report", "marks", "pause"]) {
    assert.ok(html.includes('id="practice-' + id + '"'));
  }
  const code = readSources("src/chart-practice-model.ts", "src/chart-practice-ticket.ts", "src/chart-practice-painter.ts",
    "src/chart-practice-stats.ts", "src/chart-practice-report.ts");
  assert.doesNotMatch(code, /localStorage|sessionStorage|fetch\(|invokeTauri|\.innerHTML\s*=|\.title\s*=/);
  const panel = readProjectFile("src/chart-practice.ts");
  assert.doesNotMatch(panel, /fetch\(|invokeTauri|\.innerHTML\s*=|\.title\s*=/);
  assert.match(panel, /for \(const field of \[marks, autoPause\]\)/);
  assert.match(panel, /localStorage\.setItem\(key, String\(field.checked\)\)/);
  assert.match(readProjectFile("src/chart-renderer.ts"), /if \(frame\.replaying\) frame\.practice\.paint/);
  assert.match(readProjectFile("src/chart.ts"), /if \(!view \|\| !selection\) return null;\s*return \{ candles: view\.candles/);
});

test("the watchlist picker ships as a local accessible chart dialog without new network or native access", () => {
  const html = readProjectFile("src/chart.html");
  assert.ok(readProjectFile("scripts/frontend.ts").includes('"chart-symbols.css"'));
  assert.ok(html.includes('href="./chart-symbols.css"'));
  assert.match(html, /id="show-chart-symbols"[^>]*aria-keyshortcuts="Control\+K Meta\+K"/);
  assert.match(html, /id="chart-symbols" role="dialog" aria-modal="true"/);
  assert.match(html, /id="chart-symbol-query"[^>]*role="combobox"[^>]*aria-controls="chart-symbol-results"/);
  assert.match(html, /id="chart-symbol-results" role="listbox"/);
  const code = readSources("src/chart-symbols.ts", "src/chart-symbol-model.ts", "src/chart-watch-source.ts");
  assert.doesNotMatch(code, /\.title\s*=|\.innerHTML\s*=|invokeTauri|fetch\(|WebSocket/);
  assert.match(readProjectFile("src/main.ts"), /serveChartWatchlist\(getSelectedProducts,/);
});

test("drawing shortcuts and the plot menu ship with the static frontend and no new native capabilities", () => {
  const html = readProjectFile("src/chart.html");
  const build = readProjectFile("scripts/frontend.ts");
  const hints = readProjectFile("src/chart-tool-hints.ts");
  for (const name of ["chart-drawing-favorites", "chart-quick-measure", "chart-context-menu"]) {
    assert.ok(build.includes('"' + name + '.css"'));
    assert.ok(html.includes('href="./' + name + '.css"'));
  }
  for (const id of ["drawing-magnet", "stay-in-drawing", "toggle-drawing-favorites"]) {
    assert.ok(html.includes('id="' + id + '"'));
    assert.ok(hints.includes('case "' + id + '"'));
  }
  assert.match(html, /id="chart-context-menu" role="menu"/);
  assert.match(html, /aria-keyshortcuts="Shift\+F10 Alt\+R"/);
  assert.match(html, /aria-keyshortcuts="Alt\+H"/);
  assert.match(html, /aria-keyshortcuts="Alt\+V"/);
  const code = readSources("src/chart-copy.ts", "src/chart-context-menu.ts", "src/chart-quick-measure.ts",
    "src/chart-drawing-favorites.ts", "src/chart-drawing-modes.ts");
  assert.doesNotMatch(code, /\.title\s*=|\.innerHTML\s*=|invokeTauri|clipboard\.read|fetch\(/);
});

test("bar analysis and the shortcut guide stay in the chart with local controls", () => {
  const html = readProjectFile("src/chart.html");
  assert.ok(readProjectFile("scripts/frontend.ts").includes('"chart-shortcuts.css"'));
  assert.ok(html.includes('href="./chart-shortcuts.css"'));
  assert.match(html, /id="show-chart-shortcuts"[^>]*aria-controls="chart-shortcuts"/);
  for (const id of ["compare", "vwap"]) {
    assert.ok(html.includes('id="anchor-' + id + '" hidden'));
    assert.ok(readProjectFile("src/chart-context-menu.ts").includes('options.setAnchor("' + id + '"'));
  }
  const code = readSources("src/chart-anchor-view.ts", "src/chart-anchors.ts", "src/chart-shortcuts.ts",
    "src/chart-sidebar-range.ts");
  assert.doesNotMatch(code, /\.title\s*=|\.innerHTML\s*=|invokeTauri|fetch\(|localStorage/);
});

test("price profiles and key levels ship in hidden chart panels with local controls", () => {
  const html = readProjectFile("src/chart.html");
  for (const [name, key] of [["profile", "B"], ["levels", "K"]]) {
    assert.ok(readProjectFile("scripts/frontend.ts").includes('"chart-' + name + '.css"'));
    assert.ok(html.includes('href="./chart-' + name + '.css"'));
    assert.ok(html.includes('id="sidebar-' + name + '" hidden'));
    assert.match(html, new RegExp('id="sidebar-' + name + '-toggle"[^>]*aria-keyshortcuts="Alt[+]' + key + '"'));
  }
  const source = readSources("src/chart-profile.ts", "src/chart-profile-panel.ts", "src/chart-profile-model.ts",
    "src/chart-profile-painter.ts", "src/chart-level-model.ts", "src/chart-levels.ts", "src/chart-level-painter.ts");
  assert.doesNotMatch(source, /\.title\s*=|\.innerHTML\s*=|invokeTauri|fetch\(|scrollIntoView\(|setViewport\(/);
  const menu = readProjectFile("src/chart-context-menu.ts");
  assert.ok(menu.includes('action("profile-start"') && menu.includes('action("profile-end"'));
});

test("chart view controls ship with the static chart and keep new visual guides opt-in", () => {
  const html = readProjectFile("src/chart.html");
  assert.ok(readProjectFile("scripts/frontend.ts").includes('"chart-interval-favorites.css"'));
  assert.match(html, /href="\.\/chart-interval-favorites\.css"/);
  assert.deepEqual([...html.matchAll(/data-chart-style="([^"]+)"/g)].map(match => match[1]),
    ["candles", "hollow", "bars", "high-low", "line", "line-markers", "step-line", "area"]);
  for (const id of ["mean", "watermark", "period-breaks"]) {
    assert.ok(html.includes('id="toggle-' + id + '" type="button" aria-pressed="false"'));
    assert.ok(readProjectFile("src/chart-toolbar.ts").includes('bindVisibility("' + id + '", false)'));
  }
  assert.match(html, /id="price-scale-percent"[^>]*aria-keyshortcuts="Alt\+P"/);
  for (const mode of ["percent", "indexed"]) {
    assert.ok(html.includes('id="price-menu-' + mode + '" role="menuitemradio"'));
  }
  assert.doesNotMatch(readSources("src/chart-guides.ts", "src/chart-interval-favorites.ts", "src/chart-style.ts"),
    /\.title\s*=|\.innerHTML\s*=|invokeTauri|fetch\(/);
});

test("provides one switchable candlestick window with native controls and a compact monitor", () => {
  const chartHtml = readProjectFile("src/chart.html");
  const chartCss = readProjectFile("src/chart.css");
  const chartTypescript = chartSources;
  const chartRenderer = readProjectFile("src/chart-canvas.ts");
  const chartViewport = readProjectFile("src/chart-viewport.ts");
  const candleHistory = readSources(
    "src/candle-history.ts", "src/candle-intervals.ts", "src/candle-native-history.ts",
  );
  const frontendBuild = readProjectFile("scripts/frontend.ts");
  const rust = nativeWindowSources;
  const tauriBuild = readProjectFile("src-tauri/build.rs");
  const mainCapability = JSON.parse(
    readProjectFile("src-tauri/capabilities/main.json"),
  ) as { windows: string[]; permissions: string[] };
  const chartCapability = JSON.parse(
    readProjectFile("src-tauri/capabilities/chart.json"),
  ) as { windows: string[]; permissions: string[] };
  const tauriConfig = JSON.parse(readProjectFile("src-tauri/tauri.conf.json")) as TauriConfig;
  const chartWindows = tauriConfig.app.windows.filter(({ label }) => label === "chart");
  const chartWindow = chartWindows[0];

  assert.equal(chartWindows.length, 1);
  assert.ok(chartWindow);
  assert.equal(chartWindow.url, "chart.html");
  assert.equal(chartWindow.width, windowPixels(960));
  assert.equal(chartWindow.height, windowPixels(600));
  assert.equal(chartWindow.minWidth, windowPixels(640));
  assert.equal(chartWindow.minHeight, windowPixels(400));
  assert.equal(chartWindow.resizable, true);
  assert.equal(chartWindow.minimizable, true);
  assert.equal(chartWindow.maximizable, true);
  assert.equal(chartWindow.closable, true);
  assert.equal(chartWindow.maximized, false);
  assert.equal(chartWindow.fullscreen, false);
  assert.equal(chartWindow.decorations, true);
  assert.equal(chartWindow.alwaysOnTop, false);
  assert.equal(chartWindow.skipTaskbar, false);
  assert.equal(chartWindow.visibleOnAllWorkspaces, false);
  assert.equal(chartWindow.visible, false);
  assert.equal(chartWindow.focus, false);
  for (const label of ["main", "about", "settings"]) {
    assert.equal(tauriConfig.app.windows.find((window) => window.label === label)?.skipTaskbar, true);
  }

  assert.match(chartHtml, /<canvas[\s\S]*?id="candle-canvas"[\s\S]*?role="application"/);
  assert.match(chartHtml, /id="candle-canvas"[\s\S]*?aria-roledescription="交互式 K 线图"[\s\S]*?tabindex="0"[\s\S]*?aria-describedby="chart-summary chart-navigation-help"/);
  assert.match(chartHtml, /id="interval-toolbar"[\s\S]*?role="toolbar"/);
  assert.match(chartHtml, /data-interval="1h" aria-pressed="true"/);
  assert.doesNotMatch(chartHtml, /data-interval="(?!1h")[^"]+" aria-pressed="true"/);
  assert.match(chartHtml, /id="legend-interval">1小时<\/span>/);
  assert.match(chartTypescript, /if \(changed \|\| reason === "open"\) \{\s*selectedInterval = switchInterval\(intervalPreference.value, parsed\)/);
  assert.match(chartTypescript, /if \(!range\) intervalPreference.remember\(interval\)[\s\S]*?if \(interval === selectedInterval\)/);
  assert.match(chartTypescript, /if \(interval === selectedInterval\)[\s\S]*?return;\s*\}\s*(?:\/\/[^\n]*\s*)*if \(!range\) viewPreference\.followLatest\(\);\s*selectedInterval = interval;/);
  assert.match(chartTypescript, /"chart-selection-changed"[\s\S]*?acceptSelection\(event\.payload, "open"\)/);
  assert.match(chartTypescript, /"focus", \(\) => void refreshSelectionFromNative\("sync"\)/);
  assert.match(chartTypescript, /"online", \(\) => void refreshSelectionFromNative\("refresh"\)/);
  for (const interval of ["1m", "5m", "15m", "1h", "1d"]) {
    assert.match(chartHtml, new RegExp(`data-interval="${interval}"`));
  }
  assert.match(chartHtml, /id="interval-menu-toggle"[^>]*aria-controls="interval-options"/);
  assert.match(chartHtml, /id="interval-options"[^>]*hidden/);
  for (const tool of ["text", "range"]) {
    assert.match(chartHtml, new RegExp(`data-drawing-tool="${tool}" aria-label="[^"]+"`));
  }
  assert.match(chartHtml, /id="delete-drawing"[^>]+aria-label=/);
  assert.match(chartHtml, /id="drawing-canvas" aria-hidden="true"/);
  assert.match(chartHtml, /id="drawing-text-editor"[^>]*hidden>[\s\S]*?<textarea id="drawing-text-input"/);
  assert.match(chartHtml, /id="drawing-text-cancel"[\s\S]*?id="drawing-text-save"/);
  assert.match(chartHtml, /双击绘图区添加文字注释/);
  assert.doesNotMatch(chartHtml, /id="(?:close|minimize)-chart"|chart-window-controls/);
  assert.doesNotMatch(chartTypescript, /minimize_chart_window/);
  assert.match(chartHtml, /id="state-message"[\s\S]*?aria-live="polite"/);
  assert.match(chartHtml, /id="retry-button"/);
  assert.doesNotMatch(chartHtml + chartCss + chartTypescript, /view-toolbar|(?:id="|#)(?:zoom-out|zoom-in|pan-left|pan-right|reset-view)\b/);
  assert.match(chartHtml, /id="view-caption"/);
  assert.match(chartHtml, /<footer class="chart-footer">[\s\S]*?<time id="chart-clock" role="timer"[\s\S]*?<select id="chart-timezone" aria-label="选择图表时区"/);
  const footer = chartHtml.match(/<footer class="chart-footer">[\s\S]*?<\/footer>/)?.[0] ?? "";
  assert.match(footer, /id="go-to-start"[\s\S]*?id="go-to-latest"[\s\S]*?id="chart-timezone"/);
  for (const range of ["1D", "5D", "1M", "3M", "6M", "1Y"]) {
    assert.match(footer, new RegExp(`data-chart-range="${range}"`));
  }
  for (const id of ["sidebar-data-toggle", "sidebar-objects-toggle", "sidebar-object-list", "sidebar-delete-selected"]) {
    assert.match(chartHtml, new RegExp(`id="${id}"`));
  }
  const topToolbar = chartHtml.match(/<header class="chart-header"[^>]*>[\s\S]*?<\/header>/)?.[0] ?? "";
  for (const id of ["chart-symbol", "interval-toolbar", "undo-drawing", "redo-drawing", "chart-theme-toggle", "toggle-horizontal-grid", "toggle-vertical-grid", "toggle-volume"]) {
    assert.ok(topToolbar.includes(`id="${id}"`));
  }
  const toolRail = chartHtml.match(/<nav class="chart-tool-rail"[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";
  assert.match(toolRail, /id="toggle-crosshair"[\s\S]*?data-drawing-tool="trend"[\s\S]*?id="delete-drawing"/);
  const plotPane = chartHtml.match(/<section class="chart-stage"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(plotPane, /id="candle-canvas"[\s\S]*?id="legend-product-icon"[\s\S]*?id="legend-values"/);
  assert.match(plotPane, /id="price-axis-drag"[^>]*tabindex="0"[^>]*aria-controls="price-scale-menu"/);
  assert.match(plotPane, /id="price-scale-auto"[^>]*aria-pressed="true">A<\/button>/);
  assert.match(plotPane, /id="price-scale-log"[^>]*aria-pressed="false">L<\/button>/);
  assert.match(plotPane, /id="price-scale-menu" role="menu"[^>]*hidden/);
  assert.match(plotPane, /id="price-menu-auto" role="menuitemcheckbox"/);
  assert.match(plotPane, /id="price-menu-linear" role="menuitemradio"/);
  assert.match(plotPane, /id="price-menu-log" role="menuitemradio"/);
  assert.match(chartCss, /#price-axis-drag\s*\{[^}]*width:\s*var\(--price-axis-width\);[^}]*cursor:\s*ns-resize;[^}]*touch-action:\s*none;/);
  assert.match(chartHtml, /在图表上滚轮或使用加减键缩放/);
  assert.match(chartHtml, /按 Home 查看最早已加载数据，按 End 查看最新数据，按 0 或双击时间轴重置视图/);
  assert.match(chartHtml, /<script type="module" src="\.\/chart\.js"><\/script>/);
  assert.match(chartCss, /\.chart-shell\s*\{[^}]*height:\s*100%;/);
  assert.match(chartCss, /:root\s*\{[^}]*color-scheme: dark;/);
  assert.match(chartCss, /:root\[data-theme="light"\]\s*\{[^}]*color-scheme: light;[^}]*--pane:\s*#ffffff;/);
  assert.match(chartCss, /#candle-canvas\s*\{[\s\S]*?width:\s*100%;[\s\S]*?height:\s*100%;/);
  assert.match(chartCss, /#candle-canvas\s*\{[^}]*touch-action:\s*none;/);
  assert.match(chartCss, /#candle-canvas\s*\{[^}]*overscroll-behavior:\s*none;/);
  assert.match(chartCss, /#candle-canvas\s*\{[\s\S]*?cursor:\s*crosshair/);
  assert.doesNotMatch(chartCss, /cursor:\s*grabb?ing|cursor:\s*grab\b/);
  assert.match(chartHtml, /<canvas id="crosshair-canvas" aria-hidden="true"><\/canvas>/);
  assert.match(chartHtml, /id="history-start-marker" role="img" aria-label="已确认的历史起点" hidden/);
  assert.match(chartHtml, /id="current-price-canvas" aria-hidden="true"/);
  assert.match(chartHtml, /id="current-price-marker" role="img" aria-label="当前价格" hidden/);
  assert.match(chartCss, /#current-price-marker,\s*#history-start-marker,\s*\.crosshair-marker\s*\{[^}]*pointer-events:\s*none;/);
  assert.match(chartHtml, /确认已到达历史起点后，日期轴才会显示起点旗标/);
  assert.match(chartRenderer, /layoutChartTimeAxis\(viewport, candles\.length/);
  assert.doesNotMatch(chartTypescript, /isCandleViewportFull/);
  assert.match(chartCss, /#crosshair-canvas\s*\{[\s\S]*?pointer-events:\s*none;/);
  assert.match(chartCss, /#candle-canvas:focus-visible/);

  assert.match(chartTypescript, /createCandleHistoryLoader\(\{/);
  assert.match(chartRenderer, /devicePixelRatio/);
  assert.match(chartTypescript, /new ResizeObserver\(scheduleDraw\)/);
  assert.match(chartTypescript, /listen<string>\("chart-selection-changed"/);
  assert.match(chartTypescript, /invokeTauri<unknown>\("get_chart_selection"\)/);
  assert.match(chartTypescript, /invokeTauri<void>\("close_chart_window"\)/);
  assert.match(chartHtml, /<main [^>]*aria-keyshortcuts="F11"/);
  assert.match(chartTypescript, /event\.key !== "F11"[\s\S]*?event\.preventDefault\(\);\s*if \(!event\.repeat && !event\.isComposing\) void handleWindowShortcut\("F11"\);\s*}, true\)/);
  assert.match(chartTypescript, /invokeTauri<boolean>\("set_chart_fullscreen", \{\s*fullscreen: key === "F11" \? null : false/);
  assert.match(chartTypescript, /if \(key === "Escape" && !wasFullscreen\) await closeChart\(\)/);
  assert.match(chartTypescript, /event\.key !== "Escape"/);
  assert.match(chartTypescript, /if \(!event\.repeat\) void handleWindowShortcut\("Escape"\)/);
  assert.match(chartTypescript, /document\.visibilityState === "hidden"[\s\S]*?abortHistoryRequest\(\)/);
  assert.match(chartTypescript, /document\.addEventListener\("drop"[\s\S]*?event\.preventDefault\(\)/);
  assert.match(chartTypescript, /from "\.\/chart-viewport\.js"/);
  assert.match(chartTypescript, /viewport = navigation\.viewport/);
  assert.match(chartTypescript, /state\.navigation\?\.zoom\(scale, anchor\)/);
  assert.match(chartTypescript, /candleViewportBounds\(viewport, candles\.length\)/);
  assert.match(chartRenderer, /candleBarGeometry\(plot\.width, viewport\.count\)/);
  assert.match(chartHtml, /id="history-message"[\s\S]*?aria-live="polite"/);
  assert.match(chartHtml, /id="load-older"[\s\S]*?aria-label="继续加载更早的同源 K 线"/);
  assert.match(chartRenderer, /index \+ 0\.5 - viewport\.start/);
  assert.match(chartRenderer, /context\.rect\(plot\.left, plot\.top, plot\.width, plot\.height\)[\s\S]*?context\.clip\(\)/);
  assert.match(chartTypescript, /addEventListener\("wheel", handleCanvasWheel, \{ passive: false \}\)/);
  assert.match(chartTypescript, /event\.preventDefault\(\)[\s\S]*?zoomViewport\(Math\.exp/);
  for (const pointerEvent of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
    assert.match(chartTypescript, new RegExp(`addEventListener\\("${pointerEvent}"`));
  }
  assert.match(chartTypescript, /setPointerCapture\(event\.pointerId\)/);
  assert.match(chartTypescript, /releasePointerCapture\(activePan\.pointerId\)/);
  assert.match(chartTypescript, /addEventListener\("dblclick"[\s\S]*?crosshairScale\.plot\.height[\s\S]*?state\.resetViewport\(\)/);
  assert.match(chartTypescript, /case "ArrowLeft"[\s\S]*?case "ArrowRight"[\s\S]*?case "Home"[\s\S]*?case "End"[\s\S]*?case "0"/);
  assert.match(chartTypescript, /当前显示第 \$\{bounds\.startIndex \+ 1\} 至 \$\{bounds\.endIndex\} 根/);
  assert.doesNotMatch(chartTypescript, /\.innerHTML\s*=|location\.(?:assign|replace)|window\.open/);
  assert.match(chartViewport, /export const MIN_VISIBLE_CANDLES = 12/);
  assert.match(chartViewport, /scale > 1/);
  assert.match(chartViewport, /Positive values[\s\S]*?newer candles/);
  assert.match(candleHistory, /if \(!isCandleSource\(marketSource\)\)\s*\{\s*throw new CandleHistoryError\(\s*"unsupported-source"/);
  assert.match(candleHistory, /if \(marketSource === "bitget"\)[\s\S]*?getBitgetSymbol\(product\)/);
  assert.match(chartTypescript, /elements\.axisCurrency\.textContent = productQuoteCurrency\(product\)/);
  assert.match(chartTypescript, /当前买一价 bid1/);
  assert.doesNotMatch(candleHistory, /marketSource\s*=\s*"coinbase"|fallback/i);
  assert.match(frontendBuild, /"chart\.html"/);
  assert.match(frontendBuild, /"chart\.css"/);

  assert.deepEqual(mainCapability.windows, ["main"]);
  assert.equal(mainCapability.permissions.includes("allow-show-chart-window"), true);
  assert.deepEqual(mainCapability.permissions.filter(p => p.includes("market")), [
    "allow-start-market-feed", "allow-update-market-feed", "allow-market-catalog", "allow-market-backups",
  ]);
  for (const label of ["about", "settings"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${label}.json`), /allow-.*market/);
  }
  for (const command of ["start_market_feed", "update_market_feed", "market_catalog", "market_backups",
    "fetch_asset_info", "fetch_market_history", "cancel_market_history"]) {
    assert.ok(tauriBuild.includes(`"${command}"`));
    assert.ok(rust.includes(`::${command},`));
  }
  assert.deepEqual(chartCapability.windows, ["chart"]);
  assert.deepEqual(chartCapability.permissions, [
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "allow-get-chart-selection",
    "allow-close-chart-window",
    "allow-set-chart-title",
    "allow-set-chart-fullscreen",
    "allow-start-market-feed",
    "allow-update-market-feed",
    "allow-fetch-asset-info",
    "allow-fetch-market-history",
    "allow-cancel-market-history",
    "allow-read-candle-history",
    "allow-write-candle-history",
    "allow-candle-migration-status",
    "allow-import-candle-history",
  ]);
  for (const command of ["read_candle_history", "write_candle_history", "candle_migration_status", "import_candle_history"]) {
    assert.ok(tauriBuild.includes(`"${command}"`));
    assert.ok(rust.includes(`candle_history::${command}`));
    for (const label of ["main", "settings", "about"]) {
      assert.ok(!readProjectFile(`src-tauri/capabilities/${label}.json`).includes(command.replaceAll("_", "-")));
    }
  }
  assert.doesNotMatch(
    JSON.stringify(chartCapability),
    /(?:allow-create|allow-set-size|allow-set-fullscreen|core:window:default|\*)/,
  );
  assert.match(tauriBuild, /"show_chart_window"/);
  assert.match(tauriBuild, /"get_chart_selection"/);
  assert.doesNotMatch(tauriBuild, /"minimize_chart_window"/);
  assert.match(tauriBuild, /"close_chart_window"/);
  assert.match(tauriBuild, /"set_chart_title"/);
  assert.match(rust, /chart_window::set_chart_title,/);
  assert.match(rust, /fn set_chart_title\(window: WebviewWindow, title: String\)[^{]+\{\s*validate_chart_window\(window\.label\(\)\)\?;\s*validate_chart_title\(&title\)\?;\s*window\.set_title\(&title\)/);
  for (const label of ["main", "settings", "about"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${label}.json`), /allow-set-chart-title/);
  }
  assert.match(tauriBuild, /"set_chart_fullscreen"/);
  assert.match(rust, /fn set_chart_fullscreen[^{]+\{\s*validate_chart_window\(window\.label\(\)\)\?;\s*update_chart_fullscreen\(&window, fullscreen\)/);
  assert.match(rust, /fn hide_chart_window[\s\S]*?update_chart_fullscreen\(&chart, Some\(false\)\)[\s\S]*?chart\.hide\(\)/);
  assert.match(rust, /const CHART_SELECTION_EVENT: &str = "chart-selection-changed"/);
  assert.match(rust, /fn show_chart_window[\s\S]*?chart\.show\(\)[\s\S]*?chart\.maximize\(\)/);
  assert.match(rust, /fn close_chart_window[\s\S]*?validate_chart_window\(window\.label\(\)\)\?;\s*hide_chart_window\(&app\)/);
  assert.match(rust, /fn hide_chart_window[\s\S]*?\.hide\(\)[\s\S]*?store\(false[\s\S]*?ActivationPolicy::Accessory[\s\S]*?show_main_window\(app\)/);
  assert.doesNotMatch(rust, /fn minimize_chart_window/);
  assert.match(rust, /ActivationPolicy::Regular/);
  assert.match(rust, /RunEvent::Reopen[\s\S]*?ChartWindowState[\s\S]*?chart\.unminimize\(\)[\s\S]*?chart\.show\(\)[\s\S]*?chart\.set_focus\(\)/);
  assert.match(rust, /hides_on_close[\s\S]*?label == CHART_WINDOW_LABEL/);
  assert.doesNotMatch(rust, /WebviewWindowBuilder|WebviewWindow::new/);
  const showChartFunction = rust.match(
    /fn show_chart_window[\s\S]*?\r?\n}/,
  )?.[0];
  assert.ok(showChartFunction);
  assert.match(showChartFunction, /chart\.unminimize\(\)[^;]*;\s*let restore_maximized\s*=\s*place_chart_on_primary_monitor\(&chart, was_open\)[^;]*;\s*chart\.show\(\)/);
  assert.match(showChartFunction, /if !was_open \|\| restore_maximized \{[\s\S]*?chart\.maximize\(\)/);
  const placement = rust.match(/fn place_chart_on_primary_monitor\b[\s\S]*?\r?\n}/)?.[0];
  assert.ok(placement);
  assert.match(placement, /chart\.primary_monitor\(\)\?[\s\S]*?if was_open\s*&& chart\s*\.current_monitor\(\)\?[\s\S]*?current\.position\(\) == primary\.position\(\)[\s\S]*?return Ok\(false\)/);
  assert.match(placement, /return Ok\(false\);\s*\}[\s\S]*?update_chart_fullscreen\(chart, Some\(false\)\)\?;\s*let was_maximized/);
  assert.match(placement, /let was_maximized = chart\.is_maximized\(\)\?;\s*if was_maximized \{\s*chart\.unmaximize\(\)\?;\s*}\s*let position = primary\.work_area\(\)\.position;/);
  assert.match(placement, /position\.to_logical::<f64>\(primary\.scale_factor\(\)\)[\s\S]*?chart\.set_position\(position\)\?;\s*Ok\(was_maximized\)/);
  assert.doesNotMatch(placement, /main_window|MAIN_WINDOW_LABEL/);
  assert.doesNotMatch(showChartFunction, /main\.(?:hide|close)\(|hide_main_window/);
});

test("provides a compact single-instance About window with a scoped repository link", () => {
  const aboutHtml = readProjectFile("src/about.html");
  const aboutCss = readProjectFile("src/about.css");
  const aboutTypescript = readProjectFile("src/about.ts");
  const frontendBuild = readProjectFile("scripts/frontend.ts");
  const license = readProjectFile("LICENSE");
  const cargoManifest = readProjectFile("src-tauri/Cargo.toml");
  const rust = nativeWindowSources;
  const packageMetadata = JSON.parse(readProjectFile("package.json")) as {
    version: string;
    license: string;
  };
  const packageLock = JSON.parse(readProjectFile("package-lock.json")) as {
    packages: Record<string, { license?: string }>;
  };
  const mainCapability = JSON.parse(readProjectFile("src-tauri/capabilities/main.json")) as {
    windows: string[];
  };
  const aboutCapability = JSON.parse(readProjectFile("src-tauri/capabilities/about.json")) as {
    windows: string[];
    permissions: Array<{
      identifier: string;
      allow: Array<{ url: string }>;
    }>;
  };
  const tauriConfig = JSON.parse(readProjectFile("src-tauri/tauri.conf.json")) as TauriConfig;
  const aboutWindow = tauriConfig.app.windows.find(({ label }) => label === "about");

  assert.ok(aboutWindow);
  assert.equal(aboutWindow.title, "关于 Crypto Top");
  assert.equal(aboutWindow.url, "about.html");
  assert.equal(aboutWindow.width, windowPixels(320));
  assert.equal(aboutWindow.height, windowPixels(280));
  assert.equal(aboutWindow.minWidth, aboutWindow.width);
  assert.equal(aboutWindow.maxWidth, aboutWindow.width);
  assert.equal(aboutWindow.minHeight, aboutWindow.height);
  assert.equal(aboutWindow.maxHeight, aboutWindow.height);
  assert.equal(aboutWindow.resizable, false);
  assert.equal(aboutWindow.maximizable, false);
  assert.equal(aboutWindow.decorations, true);
  assert.equal(aboutWindow.alwaysOnTop, true);
  assert.equal(aboutWindow.skipTaskbar, true);
  assert.equal(aboutWindow.center, true);
  assert.equal(aboutWindow.visible, false);
  assert.equal(aboutWindow.focus, false);
  assert.equal(tauriConfig.version, packageMetadata.version);

  assert.match(aboutHtml, /src="app-icon\.svg"/);
  assert.match(aboutHtml, /id="app-version">\{\{APP_VERSION\}\}/);
  assert.match(aboutHtml, /<script type="module" src="\.\/about\.js"><\/script>/);
  assert.match(
    aboutHtml,
    /<button[\s\S]*?id="repository-link"[\s\S]*?aria-label="在 GitHub 上打开 Crypto Top 仓库"/,
  );
  assert.match(aboutHtml, /<svg[\s\S]*?aria-hidden="true"/);
  assert.doesNotMatch(aboutHtml, /https:\/\/github\.com\//);
  assert.match(aboutHtml, /GNU GPL v3\.0/);
  assert.match(aboutHtml, /GPL-3\.0-only/);
  assert.doesNotMatch(aboutHtml, /<details\b|\{\{GPL_LICENSE_TEXT\}\}|class="license-text"/);
  assert.match(
    aboutCss,
    /\.identity-card\s*\{[\s\S]*?grid-template-columns:\s*62px minmax\(0, 1fr\) 38px/,
  );
  assert.match(aboutCss, /\.github-link:focus-visible/);

  const repositoryUrl = aboutTypescript.match(/const repositoryUrl = "([^"]+)"/)?.[1];
  assert.ok(repositoryUrl);
  assert.match(repositoryUrl, /^https:\/\/github\.com\/[a-z\d-]+\/btc-price-monitor$/i);
  assert.match(aboutTypescript, /\.openUrl\(repositoryUrl\)/);
  assert.doesNotMatch(aboutTypescript, /location\.(?:assign|replace)|window\.open/);

  assert.match(frontendBuild, /"about\.html"/);
  assert.match(frontendBuild, /"about\.css"/);
  assert.match(frontendBuild, /"assets", "app-icon\.svg"/);
  assert.match(frontendBuild, /"LICENSE\.txt"/);
  assert.match(frontendBuild, /"src-tauri", "tauri\.conf\.json"/);
  assert.match(frontendBuild, /\{\{APP_VERSION\}\}/);
  assert.doesNotMatch(frontendBuild, /\{\{GPL_LICENSE_TEXT\}\}/);
  assert.match(rust, /MenuItem::with_id\(app, "about", "关于 Crypto Top"/);
  assert.match(rust, /"about"\s*=>\s*Some\(TrayAction::ShowAbout\)/);
  assert.match(rust, /Some\(TrayAction::ShowAbout\)\s*=>\s*\{[\s\S]*?show_about_window\(app\)/);
  assert.match(rust, /WindowEvent::CloseRequested[\s\S]*?hides_on_close\(window\.label\(\)\)/);
  assert.match(rust, /\.plugin\(tauri_plugin_opener::init\(\)\)/);
  assert.match(cargoManifest, /^tauri-plugin-opener = "2"$/m);
  assert.deepEqual(mainCapability.windows, ["main"]);
  assert.deepEqual(aboutCapability.windows, ["about"]);
  assert.deepEqual(aboutCapability.permissions, [
    {
      identifier: "opener:allow-open-url",
      allow: [{ url: repositoryUrl }],
    },
  ]);
  assert.deepEqual(tauriConfig.app.security.capabilities, [
    "main-capability",
    "about-capability",
    "chart-capability",
    "settings-capability",
    "game-compatibility",
  ]);
  assert.doesNotMatch(JSON.stringify(aboutCapability), /opener:default|\*/);
  assert.equal(packageMetadata.license, "GPL-3.0-only");
  assert.equal(packageLock.packages[""].license, packageMetadata.license);
  assert.match(cargoManifest, /^license = "GPL-3\.0-only"$/m);
  assert.match(license, /GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
  assert.match(license, /END OF TERMS AND CONDITIONS/);
  assert.equal(tauriConfig.bundle.licenseFile, "../LICENSE");
});

test("game compatibility is scoped to Windows Settings and leaves native topmost recovery independent", () => {
  const capability = JSON.parse(readProjectFile("src-tauri/capabilities/game-compatibility.json"));
  assert.deepEqual(capability.windows, ["settings"]);
  assert.deepEqual(capability.platforms, ["windows"]);
  assert.deepEqual(capability.permissions, ["allow-get-game-compatibility", "allow-set-game-compatibility"]);
  for (const label of ["main", "about", "chart", "settings"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${label}.json`), /game-compatibility/);
  }
  assert.doesNotMatch(readProjectFile("src-tauri/src/monitor_window/topmost.rs"), /game_compat|nvapi/i);
  for (const command of ["get_game_compatibility", "set_game_compatibility"]) {
    assert.ok(readProjectFile("src-tauri/build.rs").includes(`"${command}"`));
    assert.ok(readProjectFile("src-tauri/src/lib.rs").includes(`game_compat::${command}`));
  }
  assert.match(readProjectFile("src/settings.html"), /游戏兼容模式/);
  assert.doesNotMatch(readProjectFile("src/game-compat.ts"), /innerHTML|\.title\s*=|localStorage/);
});

test("isolates the tray settings window and its autostart permissions", () => {
  const config = JSON.parse(readProjectFile("src-tauri/tauri.conf.json")) as TauriConfig;
  const windows = config.app.windows.filter(({ label }) => label === "settings");
  assert.equal(windows.length, 1);
  const settings = windows[0]!;
  assert.equal(settings.url, "settings.html");
  assert.equal(settings.width, windowPixels(420));
  assert.equal(settings.height, windowPixels(280));
  assert.equal(settings.minWidth, settings.width);
  assert.equal(settings.maxWidth, settings.width);
  assert.equal(settings.minHeight, settings.height);
  assert.equal(settings.maxHeight, settings.height);
  assert.equal(settings.resizable, false);
  assert.equal(settings.maximizable, false);
  assert.equal(settings.decorations, true);
  assert.equal(settings.skipTaskbar, true);
  assert.equal(settings.visible, false);
  assert.equal(settings.focus, false);

  const capability = JSON.parse(readProjectFile("src-tauri/capabilities/settings.json")) as {
    windows: string[];
    permissions: string[];
  };
  assert.deepEqual(capability.windows, ["settings"]);
  assert.deepEqual(capability.permissions, ["allow-get-autostart-enabled", "allow-set-autostart-enabled", "allow-get-temperature-status",
    "allow-get-drawing-sync-config", "allow-set-drawing-sync-enabled"]);
  const main = JSON.parse(readProjectFile("src-tauri/capabilities/main.json")) as {permissions: string[]};
  assert.ok(main.permissions.includes("allow-pull-drawing-cloud") && main.permissions.includes("allow-push-drawing-cloud"));
  assert.ok(!main.permissions.includes("allow-set-drawing-sync-enabled"));
  for (const window of ["chart", "about"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${window}.json`), /drawing-sync|drawing-cloud/);
  }
  for (const window of ["main", "about", "chart"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${window}.json`), /autostart/);
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${window}.json`), /temperature/);
  }

  const html = readProjectFile("src/settings.html");
  const typescript = readProjectFile("src/settings.ts");
  assert.match(html, /开机自动启动/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /\btitle\s*=/i);
  assert.doesNotMatch(html, /temperature-driver|获取温度驱动/);
  assert.doesNotMatch(typescript, /\.title\s*=|localStorage|\.innerHTML\s*=/);
  const frontendBuild = readProjectFile("scripts/frontend.ts");
  assert.match(frontendBuild, /"settings\.html"/);
  assert.match(frontendBuild, /"settings\.css"/);
  const rust = nativeWindowSources;
  assert.match(rust, /MenuItem::with_id\(app, "settings", "设置"/);
  assert.match(rust, /"settings"\s*=>\s*Some\(TrayAction::ShowSettings\)/);
  const build = readProjectFile("src-tauri/build.rs");
  assert.match(build, /"get_autostart_enabled"/);
  assert.match(build, /"set_autostart_enabled"/);
});

test("drawing sync explains first download, per-market updates and deletions without a copy picker", () => {
  const html = readProjectFile("src/settings.html");
  const page = html.match(/<section id="drawing-sync-page"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(page);
  assert.match(page, /新设备.*拉取云端画线/);
  assert.match(page, /交易所.*标的.*最后修改时间.*删除/);
  assert.match(page, /id="drawing-sync-toggle"/);
  assert.match(page, /id="drawing-sync-now"[^>]*>立即同步/);
  assert.doesNotMatch(page, /冲突|副本|restore-drawing|<select/);
});

test("drawing sync help explains Windows CLI discovery and offers selectable login and status commands", () => {
  const html = readProjectFile("src/settings.html");
  const help = html.match(/<details[^>]*id="drawing-auth-help"[^>]*>([\s\S]*?)<\/details>/)?.[1];
  assert.ok(help);
  assert.match(help, /同一系统账号/);
  assert.match(help, /Windows.*官方签名.*gh\.exe.*PATH/);
  assert.match(help, /<code>gh auth login --hostname github\.com --web<\/code>/);
  assert.match(help, /<code>gh auth status --hostname github\.com<\/code>/);
  assert.match(readProjectFile("src/settings.css"), /\.drawing-auth-help p\s*\{[^}]*user-select:\s*text/);
});

test("chart-only symbol details use separate controls and hide live fundamentals in replay", () => {
  const html = readProjectFile("src/chart.html");
  const panel = readProjectFile("src/chart-asset-info.ts");
  for (const id of ["show-symbol-details", "sidebar-info-toggle", "sidebar-data-toggle", "asset-description",
    "asset-cap", "asset-rank", "asset-supply", "asset-time", "asset-retry"]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  assert.match(panel, /open && !replaying && !document.hidden/);
  assert.doesNotMatch(panel, /\.innerHTML|\.title\s*=|fetch\(/);
  for (const label of ["main", "settings", "about"]) {
    assert.doesNotMatch(readProjectFile(`src-tauri/capabilities/${label}.json`), /allow-fetch-asset-info/);
  }
});

test("routes all market transports through Rust and limits WebView connections to local IPC", () => {
  const tauriConfig = JSON.parse(readProjectFile("src-tauri/tauri.conf.json")) as TauriConfig;
  const connectSources = tauriConfig.app.security.csp["connect-src"];

  assert.deepEqual(connectSources, ["'self'", "ipc:", "http://ipc.localhost"]);
  const native = readSources("src-tauri/src/market/rest.rs", "src-tauri/src/market/socket/config.rs");
  for (const origin of [
    "https://api.exchange.coinbase.com",
    "https://api.kraken.com",
    "https://www.bitstamp.net",
    "https://api.bybit.com",
    "https://api.gateio.ws",
    "https://www.okx.com",
    "https://api.bitget.com",
    "wss://advanced-trade-ws.coinbase.com",
    "wss://ws.kraken.com",
    "wss://ws.bitstamp.net",
    "wss://api-pub.bitfinex.com",
    "wss://stream.bybit.com",
    "wss://fx-ws.gateio.ws",
    "wss://ws.okx.com",
  ]) {
    assert.equal(native.includes(origin), true, `missing native origin ${origin}`);
  }
  assert.equal(connectSources.includes("https://api-pub.bitfinex.com"), false);
  assert.equal(connectSources.some((origin) => origin.includes("*")), false);
});
