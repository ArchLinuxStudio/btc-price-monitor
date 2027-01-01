import { createChartSelection, parseChartSelection, type ChartSelection } from "./chart-selection.js";
import type { PriceFeedState } from "./price-feed-types.js";
import { productKey, venueInstrument, type Product } from "./product-model.js";

// Same-origin WebViews already share storage events. These two short-lived
// messages carry no quotes and are never read back as a persisted watchlist.
const REQUEST = "crypto-top.chart-symbols.request.v1";
const RESPONSE = "crypto-top.chart-symbols.reply.v1";

export function watchSelections(products: readonly Product[], prices: PriceFeedState["prices"]): ChartSelection[] {
  const selections: ChartSelection[] = [];
  for (const product of products) {
    const quote = prices[productKey(product)];
    const source = product.venue ?? (quote?.asset === product.id ? quote.marketSource : null);
    try {
      selections.push(createChartSelection(product, source && venueInstrument(product, source) ? source : null));
    } catch (error) {
      // An invalid saved mapping cannot be charted, but the other rows remain usable.
      if (!(error instanceof TypeError)) throw error;
    }
  }
  return selections;
}

function send(key: string, value: string) {
  localStorage.setItem(key, value);
  localStorage.removeItem(key);
}

/** Read the current feed state only when requested, including while the monitor is hidden. */
export function serveChartWatchlist(products: () => readonly Product[], state: () => PriceFeedState) {
  window.addEventListener("storage", event => {
    if (event.key !== REQUEST || !event.newValue || !/^[0-9a-z-]{1,64}$/.test(event.newValue)) return;
    try {
      const rows = watchSelections(products(), state().prices);
      send(RESPONSE, JSON.stringify({ id: event.newValue, rows }));
    } catch { /* Chart can still use explicitly pinned listings. */ }
  });
}

export function parseWatchResponse(raw: string, id: string): ChartSelection[] | null {
  try {
    const message = JSON.parse(raw);
    if (message?.id !== id || !Array.isArray(message.rows)) return null;
    const rows: ChartSelection[] = [];
    const seen = new Set<string>();
    for (const rawRow of message.rows) {
      const row = parseChartSelection(rawRow);
      if (!row || (row.marketSource && !venueInstrument(row.product, row.marketSource))) return null;
      const key = productKey(row.product);
      if (seen.has(key)) return null;
      seen.add(key);
      rows.push(row);
    }
    return rows;
  } catch { return null; }
}

let serial = 0;
export function requestChartWatchlist(): Promise<ChartSelection[] | null> {
  const id = Date.now().toString(36) + "-" + ++serial;
  return new Promise(resolve => {
    const timeout = window.setTimeout(() => finish(null), 900);
    function finish(rows: ChartSelection[] | null) {
      window.clearTimeout(timeout);
      window.removeEventListener("storage", receive);
      resolve(rows);
    }
    function receive(event: StorageEvent) {
      if (event.key !== RESPONSE || !event.newValue) return;
      const rows = parseWatchResponse(event.newValue, id);
      if (rows) finish(rows);
    }
    window.addEventListener("storage", receive);
    try { send(REQUEST, id); }
    catch { finish(null); }
  });
}
