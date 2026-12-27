export interface WatchSection {
  id: string;
  name: string;
  collapsed: boolean;
}

// Strings are product keys from the ordinary watchlist. Each header owns
// the following quotes up to the next header, including when it is collapsed.
export type WatchRow = string | WatchSection;

const STORAGE_KEY = "crypto-top.watchlist-sections.v1";

export function rowKey(row: WatchRow): string {
  return typeof row === "string" ? row : row.id;
}

export function sectionName(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "").trim();
  return Array.from(clean).slice(0, 60).join("").trimEnd();
}

export function loadWatchRows(productKeys: readonly string[], storage?: unknown): WatchRow[] {
  try {
    const target = (storage ?? globalThis.localStorage) as Pick<Storage, "getItem">;
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return productKeys.slice();
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object" || !("version" in saved) || saved.version !== 1
      || !("rows" in saved) || !Array.isArray(saved.rows)) return productKeys.slice();

    const rows: WatchRow[] = [];
    const ids = new Set<string>();
    const remaining = new Set(productKeys);
    let index = 0;
    let changed = false;
    for (const row of saved.rows) {
      if (typeof row === "string") {
        if (!remaining.delete(row)) continue;
        // v1 products always determine membership and order, even if a
        // previous write to section storage failed or a listing was removed.
        if (row !== productKeys[index]) changed = true;
        rows.push(productKeys[index++]);
      } else if (row && typeof row.id === "string" && /^section:[a-zA-Z0-9_-]+$/.test(row.id)
        && !ids.has(row.id) && typeof row.name === "string" && typeof row.collapsed === "boolean") {
        const name = sectionName(row.name);
        if (!name) {
          changed = true;
          continue;
        }
        ids.add(row.id);
        rows.push({ id: row.id, name, collapsed: row.collapsed });
      } else {
        changed = true;
      }
    }
    // Never let obsolete grouping hide a reordered or newly added listing.
    if (changed || remaining.size) {
      for (const row of rows) if (typeof row !== "string") row.collapsed = false;
      return rows.concat(productKeys.slice(index));
    }
    return rows;
  } catch {
    return productKeys.slice();
  }
}

export function saveWatchRows(rows: readonly WatchRow[], storage?: unknown): void {
  try {
    const target = (storage ?? globalThis.localStorage) as Pick<Storage, "setItem">;
    const layout = rows.some(row => typeof row !== "string") ? rows : [];
    target.setItem(STORAGE_KEY, JSON.stringify({ version: 1, rows: layout }));
  } catch {
    // The in-memory layout remains usable in a WebView with restricted storage.
  }
}

export function addSection(rows: readonly WatchRow[], beforeKey: string | null): WatchRow[] {
  const index = beforeKey === null ? rows.length : rows.findIndex(row => rowKey(row) === beforeKey);
  if (index < 0) return rows.slice();
  const sections = rows.filter((row): row is WatchSection => typeof row !== "string");
  const ids = new Set(sections.map(section => section.id));
  const names = new Set(sections.map(section => section.name));
  let number = 1;
  while (ids.has("section:" + number)) number++;
  let name = "新板块";
  for (let suffix = 2; names.has(name); suffix++) name = "新板块 " + suffix;
  const header = { id: "section:" + number, name, collapsed: false };
  return [...rows.slice(0, index), header, ...rows.slice(index)];
}

export function visibleWatchRows(rows: readonly WatchRow[]): WatchRow[] {
  let collapsed = false;
  return rows.filter(row => {
    if (typeof row === "string") return !collapsed;
    collapsed = row.collapsed;
    return true;
  });
}

function sectionEnd(rows: readonly WatchRow[], anchorIndex: number): number {
  let index = anchorIndex + 1;
  while (index < rows.length && typeof rows[index] === "string") index++;
  return index;
}

function revealProduct(rows: WatchRow[], index: number): void {
  for (let i = index - 1; i >= 0; i--) {
    const section = rows[i];
    if (typeof section === "string") continue;
    if (section.collapsed) rows[i] = { ...section, collapsed: false };
    return;
  }
}

function insertProductAt(rows: readonly WatchRow[], key: string, index: number): WatchRow[] {
  const result = [...rows.slice(0, index), key, ...rows.slice(index)];
  revealProduct(result, index);
  return result;
}

export function insertWatchProduct(
  rows: readonly WatchRow[], key: string, anchorKey: string | null,
): WatchRow[] {
  if (!key || key.startsWith("section:") || rows.includes(key)) return rows.slice();
  const anchor = rows.findIndex(row => rowKey(row) === anchorKey);
  return insertProductAt(rows, key, anchor < 0 ? rows.length : sectionEnd(rows, anchor));
}

export function moveWatchRow(
  rows: readonly WatchRow[], movingKey: string, targetKey: string, after: boolean,
): WatchRow[] {
  const from = rows.findIndex(row => rowKey(row) === movingKey);
  const to = rows.findIndex(row => rowKey(row) === targetKey);
  if (from < 0 || to < 0 || from === to) return rows.slice();

  const moving = rows[from];
  const target = rows[to];
  // A divider dropped below a folded title must leave its hidden quotes in place.
  let insert = after && typeof moving !== "string" && typeof target !== "string" && target.collapsed
    ? sectionEnd(rows, to) : to + (after ? 1 : 0);
  if (insert > from) insert--;
  if (insert === from) return rows.slice();
  const rest = rows.slice();
  rest.splice(from, 1);
  if (typeof moving === "string") return insertProductAt(rest, moving, insert);

  // Moving a divider changes membership at both ends. Keep visible quotes
  // visible if they acquire a folded title, leaving unrelated folds intact.
  if (!moving.collapsed && typeof rest[from] === "string") revealProduct(rest, from);
  const header = moving.collapsed && typeof rest[insert] === "string" ? { ...moving, collapsed: false } : moving;
  rest.splice(insert, 0, header);
  return rest;
}

export function stepWatchRow(
  rows: readonly WatchRow[], movingKey: string, direction: -1 | 1,
): WatchRow[] {
  const candidates = movingKey.startsWith("section:") ? visibleWatchRows(rows) : rows;
  const from = candidates.findIndex(row => rowKey(row) === movingKey);
  if (from < 0) return rows.slice();
  const target = candidates[from + direction];
  return target === undefined ? rows.slice() : moveWatchRow(rows, movingKey, rowKey(target), direction > 0);
}
