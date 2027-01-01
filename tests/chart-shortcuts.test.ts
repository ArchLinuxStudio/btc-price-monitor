import assert from "node:assert/strict";
import test from "node:test";
import { findChartShortcuts, isShortcutGuideKey } from "../src/chart-shortcuts.ts";

test("the shortcut catalog is grouped and contains a gesture or key for every action", () => {
  const all = findChartShortcuts("", false);
  assert.deepEqual(all.map(group => group.name), ["图表导航", "坐标轴", "绘图与测量", "回放", "窗口"]);
  for (const group of all) {
    assert.deepEqual(findChartShortcuts(" ", false, group.name), [group]);
    for (const [action, ...keys] of group.rows) assert.ok(action && keys.length && keys.every(Boolean));
  }
  assert.deepEqual(findChartShortcuts("平移", false, "回放"), []);
});

test("search matches Chinese actions, key combinations and whitespace-separated context", () => {
  const rows = (query: string) => findChartShortcuts(query, false).flatMap(section => section.rows);
  assert.deepEqual(rows("Ｐｅｒｃｅｎｔ"), []);
  assert.deepEqual(rows("百分比"), [["切换百分比刻度", "Alt+P"]]);
  assert.deepEqual(rows("Ａｌｔ ＋ ｐ"), rows("百分比"));
  assert.deepEqual(rows(" 回放   Shift+ArrowRight "), [["按所选步长前进", "Shift+→"]]);
  assert.deepEqual(rows("Ctrl+K"), [["搜索自选品种", "Ctrl+K"]]);
  assert.deepEqual(rows("Shift+空格"), [["实时图切换到上一个自选", "Shift+空格"]]);
  assert.deepEqual(rows("回放 space"), [["播放或暂停", "空格"]]);
  assert.deepEqual(rows("Alt+T"), [["模拟练习与战绩，实时图从最近 100 根开始", "Alt+T"]]);
  assert.deepEqual(rows("Alt+O"), [["图表外观、配色与模板", "Alt+O"]]);
  assert.deepEqual(rows("PNG"), [["图表快照，复制或保存 PNG", "Alt+S"]]);
  assert.deepEqual(rows("模拟 止损"), [["填入模拟止损或止盈价格", "回放中右击主图"]]);
  assert.deepEqual(rows("比较涨跌"), [["以此收盘价比较涨跌", "右击 K 线"]]);
  assert.deepEqual(rows("vwap"), [["从此处锚定 VWAP", "右击有成交量的 K 线"]]);
  assert.deepEqual(rows("TPO"), [["价格分布 · 成交量与时间 TPO", "Alt+B"]]);
  assert.deepEqual(rows("枢轴点"), [["关键价位 · 前期高低收与枢轴点", "Alt+K"]]);
  assert.deepEqual(rows("价格分布 终点"), [["从此处统计价格分布或设定终点", "右击交易 K 线"]]);
  assert.deepEqual(rows("磁吸"), rows("端点 磁吸"));
  assert.ok(rows("滚轮").length >= 2);
  assert.deepEqual(rows("？"), [["打开快捷键与手势", "?", "Shift+/"]]);
});

test("Mac notation retains Control for the all-drawings toggle and supports common key aliases", () => {
  const rows = (query: string) => findChartShortcuts(query, true).flatMap(section => section.rows);
  assert.deepEqual(rows("cmd+z"), [["撤销绘图编辑", "⌘+Z"]]);
  assert.deepEqual(rows("command+z"), rows("⌘+z"));
  assert.deepEqual(rows("Alt+G"), [["跳转到日期", "Option+G"]]);
  assert.deepEqual(rows("Ctrl+⌥+H"), [["显示或隐藏全部绘图", "Ctrl+Option+H"]]);
});

test("only question marks open help, preserving slash, modified shortcuts, repeat and IME input", () => {
  const question = {
    key: "?", keyCode: 191, code: "Slash", shiftKey: false, repeat: false, defaultPrevented: false,
    altKey: false, ctrlKey: false, metaKey: false, isComposing: false,
  };
  assert.ok(isShortcutGuideKey(question));
  assert.ok(isShortcutGuideKey({ ...question, key: "？" }));
  assert.ok(isShortcutGuideKey({ ...question, key: "/", shiftKey: true }));
  assert.ok(!isShortcutGuideKey({ ...question, key: "/", shiftKey: true, code: "Digit7" }));
  for (const key of ["/", "F11", "Escape", "Process"]) assert.equal(isShortcutGuideKey({ ...question, key }), false);
  for (const name of ["altKey", "ctrlKey", "metaKey", "defaultPrevented", "repeat", "isComposing"]) {
    assert.equal(isShortcutGuideKey({ ...question, [name]: true }), false);
  }
  assert.equal(isShortcutGuideKey({ ...question, keyCode: 229 }), false);
});
