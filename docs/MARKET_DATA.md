# Market Data Architecture

This is the authoritative developer reference for product discovery, price-source selection, UTC+0 change, and provider-specific constraints.

## Invariants

- Existing USD crypto spot products are real fiat-USD pairs. USDT, USDC, OKX's combined USD/USDC book, stablecoin bundles, and converted reference prices must never be presented as USD spot.
- Display the quote currency or unit in each ticker and the exchange beside it. For example, OKX lists `ETHUSDT` spot and `ETHUSDT.P` perpetual. Keep crypto, equity, commodity, forex, bond, index and ETF classes distinct. TradFi perpetuals are derivative contracts.
- Public data must remain free and usable without asking the user for an API key.
- Use WebSocket pushes where supported. REST covers product discovery, candles, UTC opens and current-price fallback. Bitget forex CFDs and the two Eastmoney listings each have a dedicated REST poller.
- The displayed price and UTC-day open must have the same `marketSource` and exact product. Never borrow an underlying stock price, another exchange's open, or another contract's symbol.
- UTC change is `(current / open - 1) * 100`, where `open` is the displayed exchange product's current `00:00 UTC` calendar-day open. It is not rolling 24-hour change.
- Exchange symbols are exact official mappings. Never construct another provider's pair from a base ticker or assume aliases are equivalent.

## Native market transport

Rust owns all public exchange connections. The Tauri main and chart windows use `start_market_feed` with a channel and `update_market_feed` for their own session. The WebView supplies structured products. It has no arbitrary network command or exchange origin in connect-src. The native client uses TLS verification, disabled redirects, bounded response sizes and the same system proxy support for HTTPS and WebSocket upgrades.

On Windows the [shared client checks for late proxy startup](DECISIONS.md#recover-market-connections-when-the-windows-proxy-starts-late-2026-12-30). A change replaces active socket, ticker and daily-open workers while preserving the live book and existing deadlines. Subsequent directory and history requests use the current client. A running one-off request may still complete or time out on its original connection. Other platforms keep their startup client.

Each session owns its socket tasks, bounded socket event queue, REST work and UTC retry state. A subscription change replaces the workers and event queue. Rows with the same venue and exact instrument retain their prices and opens. A reordering keeps the connections. Channel IDs and watchlist revisions prevent old replies from updating a replacement selection. The monitor coalesces publication to the existing 33 ms render cadence. The chart receives updates independently to preserve live candle extrema.

The chart requests historical or recent pages and origin evidence through `fetch_market_history`. Its series key shares the SQLite validator. Each request ID can be cancelled with `cancel_market_history`, including when cancellation reaches Rust first. The frontend still controls viewport demand, cache reads, page pacing, and candle reconciliation. The network protocol and response parsing live under `src-tauri/src/market/history/`.

## Product discovery and mappings

The main-only `market_catalog` command loads six keyless product directories independently and merges any valid results. The independent `market_backups` command supplies Bitstamp mappings. `src/market-directory.ts` applies local display labels, built-in USD mappings and the existing sort order.

- Coinbase `/products` plus `/currencies`: accept only online, tradeable `*-USD` crypto spot products and sanitize remote names.
- Bybit V5 linear instruments: accept only `symbolType=stock`, `marketRegion=US`, `contractType=LinearPerpetual`, `status=Trading`, and USDT quote/settlement. Use the official `underlyingTicker`, `symbol`, and `fullName`.
- Gate USDT futures contracts: accept only `contract_type=stocks`, `status=trading`, and non-delisting contracts. Use the official contract base and full contract name exactly.
- Bitget `/api/v3/cfd/market/tickers` supplies the forex directory. Accept only exact unsuffixed six-letter symbols for two distinct recognized currencies with a positive bid and a valid quote timestamp. Exclude metals, indices and the separate `.s` contract variant. Each row is venue-bound, e.g. `bitget:USD-CNH-CFD` for the exact `USDCNH` instrument. An empty or malformed ticker feed cannot establish a delisting.
- OKX `/api/v5/public/instruments?instType=SPOT`: accept only `state=live`, `ruleType=normal`, crypto category `1`, USDT quote, and matching exact `instId` / `baseCcy`.
- OKX `/api/v5/public/instruments?instType=SWAP`: accept only live normal linear USDT-settled swaps whose exact `instId`, `instFamily` and `uly` agree. Official `instCategory` values map `1` to crypto, `3` to equity (including ETF/index), `4` to commodity, `5` to forex and `6` to bond. Unknown categories, inverse products, pre-market listings and other quote currencies are excluded.

The directory groups exchange records by canonical product ID. Stock-related perpetuals use `{TICKER}-USDT-PERP`, OKX crypto spot uses `{TICKER}-USDT`, and its other perpetual classes use `{TICKER}-USDT-{CRYPTO|COMMODITY|FOREX|BOND}-PERP`. Each exchange keeps its own instrument code. Bybit's `symbol` can differ from its `underlyingTicker`; OKX uses its exact `instId`.

`marketListings` expands the directory into one selectable row per verified exchange instrument. For example, `COINBASE:ETHUSD` and `KRAKEN:ETHUSD` have distinct watchlist keys, `coinbase:ETH-USD` and `kraken:ETH-USD`. The display ticker on a Bybit perpetual uses its official trading symbol plus `.P`. A search may include an exchange prefix, a display ticker, a legacy symbol or the canonical ID.

For code-only directory rows, the local `market-names.ts` index supplies names verified for the individual exchange listing. It is regenerated alongside the artwork catalog with `npm run icons:generate`. This supports searches such as `OKX:Ethereum`, `Gate:Micron` and `OKX:Micron`. An unrecognized issuer remains searchable by its instrument code. [Gate Micron listing](https://www.gate.com/en-uk/futures/USDT/MU_USDT)

BTC and ETH have independently verified backup USD pairs. Search can offer these even when the Coinbase product directory fails. A successful Bitstamp directory update controls whether its corresponding entry is available. Search reports directory failures and offers a retry alongside available matches.

Older rows without a `venue` field retain automatic source selection. The ANTA stock perpetual is a documented collision: Bybit's instrument tracks Antalpha and Gate's instrument tracks ANTA Sports. New rows use venue-specific names. On loading a legacy ANTA row, the application binds it to Bybit if that mapping was saved, otherwise to Gate if its mapping was saved. [Bybit listing](https://announcements.bybit.com/en/article/new-listing-listing-of-antausdt-on-bybit-tradfi-perpetual-on-nov-17-2026-1-00pm-utc--art5bd266291033/) · [Gate contract](https://www.gate.com/en-uk/futures/USDT/ANTA_USDT)

Catalog requests have a bounded optional-source timeout. Any product directory can independently supply a usable catalog. If all are unavailable or empty, search still offers the independently verified USD pairs described above. A transient source failure preserves the selected product's last validated symbol for that source. A successful directory response is authoritative for mappings on products also present through another provider. A successful OKX directory that no longer lists a selected product clears `okxSymbol` to `null`, even for an OKX-only product, while retaining its row, class and saved order. A failed directory must not be interpreted as delisting.

Live research snapshot from 2026-08-29, recorded only as validation evidence rather than a constant: Bybit returned 168 stock-class instruments and 150 passed the strict U.S./USDT filters; Gate returned 370 active non-delisting stock-class contracts; 118 canonical tickers matched exactly across both. Provider listings change, so runtime code always consumes the current catalogs.

Provider coverage is intentionally asymmetric:

| Provider | Products | Mapping source |
| --- | --- | --- |
| Coinbase | Online real-USD crypto spot products in its directory | The exact Coinbase product ID |
| Kraken | BTC/ETH USD spot currently | Built-in, verified `BTC/USD` and `ETH/USD` mappings |
| Bitstamp | BTC/ETH plus exact USD-spot catalog intersections | Built-in defaults, then `/api/v2/markets/` filtered to enabled USD spot |
| Bitfinex | BTC/ETH USD spot currently | Built-in, verified `tBTCUSD` and `tETHUSD`; no approved runtime REST directory |
| Bybit | Strictly filtered U.S. stock-related USDT perpetuals in its live directory | Official `underlyingTicker` and `symbol` |
| Gate | Active stock-class USDT perpetuals in its live directory | Official contract base/name |
| OKX | Crypto USDT spot plus crypto/TradFi USDT linear perpetuals | Official category and exact `instId` |
| Bitget | Forex CFDs quoted in the second currency of each pair | Exact `symbol` in the CFD ticker list |
| Eastmoney | Delayed DJIA index in points and DIA ETF in USD | Fixed [market and symbol pairs](#eastmoney-dow-index-and-dia) `100.DJIA` and `107.DIA` |

Stored fields are syntax-validated and product-class validated before reuse, including across chart selection. Gate mappings must also equal the canonical ticker. Bybit mappings may differ from the underlying ticker and therefore remain the exact official symbol captured from its directory rather than a reconstructed string. `getOkxSymbol` checks the stored `instId` against the product's ID, display symbol, quote currency, class and market type; real-USD products cannot acquire an OKX USDT mapping.

## Provider transports

### Coinbase

- Price: `wss://advanced-trade-ws.coinbase.com`, dynamic `ticker` subscription for selected USD-spot IDs plus `heartbeats`.
- Current-price fallback: `https://api.exchange.coinbase.com/products/{productId}/ticker`.
- Catalog: `https://api.exchange.coinbase.com/products` and `/currencies`.
- UTC open: one-hour Exchange candles from current UTC midnight through now; sort/filter and use the earliest returned candle's open.
- Coinbase REST quotes retain `marketSource: "coinbase"` while using `source: "coinbaseRest"`.
- REST freshness uses the ticker payload's last-trade `time`, not HTTP receipt time, so an old quiet-market trade cannot look newly received.

### Kraken

- Price: `wss://ws.kraken.com/v2`, ticker updates triggered by trades; the connection sends application-level ping messages.
- Current coverage: exact built-in BTC/USD and ETH/USD mappings only.
- UTC open: one combined `https://api.kraken.com/0/public/Ticker` request for missing mapped products; field `o` is Kraken's UTC-day open.

### Bitstamp

- Price: `wss://ws.bitstamp.net`, one `live_trades_{market_symbol}` subscription per exact mapping.
- Trade payloads may expose `price_str` or `price`; prefer the microsecond exchange timestamp.
- UTC open: `/api/v2/ohlc/{market}/?step=3600&limit=24&start=...&end=...`; select the earliest current-day candle with a positive open and `volume > 0` so an empty fill bucket cannot become the daily open.
- Rust retrieves the markets and OHLC through the same native client. Bitstamp backup refresh is independent of the other directories.

### Bitfinex

- Price and UTC open share `wss://api-pub.bitfinex.com/ws/2`.
- Each mapped product subscribes to `trades` and `candles` key `trade:1D:{symbol}`. Current built-in BTC/ETH coverage uses four channels. Any future expansion of exact Bitfinex mappings must partition connections as needed to respect the provider's per-socket channel limit; the watchlist itself no longer supplies an eight-product safety bound.
- Bind dynamic `chanId` values from subscription acknowledgements. Trade snapshots may be newest-first; select maximum MTS. Handle `te`, `tu`, and `[chanId,"hb"]` correctly.
- Every expected trade/candle subscription must receive a unique acknowledgement. A rejection or 10-second incomplete-ACK timeout closes the socket and enters normal reconnect backoff.
- Candle control/data events must not update trade freshness. Accept a UTC open only when its MTS equals current UTC midnight and volume is positive.
- Keep public WSS as the only Bitfinex transport. There is no REST fallback or custom Bitfinex directory in this migration.

### Bybit stock-related perpetuals

- Catalog: `https://api.bybit.com/v5/market/instruments-info?category=linear&symbolType=stock&status=Trading&limit=1000` with the strict metadata filters above.
- Price: `wss://stream.bybit.com/v5/public/linear`, one exact `tickers.{symbol}` argument per selected Bybit product.
- The socket must acknowledge the subscription; a rejection or 10-second ACK timeout reconnects. Application ping messages keep the public connection active.
- Current-price fallback: `/v5/market/tickers?category=linear&symbol={symbol}`. REST quotes retain `marketSource: "bybit"` with `source: "bybitRest"`.
- UTC open: `/v5/market/kline?category=linear&symbol={symbol}&interval=D&start=...&end=...&limit=2`; accept only a candle whose start equals current UTC midnight exactly.

### Gate stock-related perpetuals

- Catalog: `https://api.gateio.ws/api/v4/futures/usdt/contracts`, filtered to active non-delisting stock-class contracts.
- Price: `wss://fx-ws.gateio.ws/v4/ws/usdt`, channel `futures.tickers` with exact contract names. The subscription payload timestamp is generated when each socket opens rather than cached at construction.
- The socket must acknowledge the subscription; a rejection or 10-second ACK timeout reconnects.
- Current-price fallback: `/api/v4/futures/usdt/tickers?contract={contract}`. REST quotes retain `marketSource: "gate"` with `source: "gateRest"`.
- UTC open: `/api/v4/futures/usdt/candlesticks?contract={contract}&interval=1d&from=...&to=...`; accept only a candle whose `t` equals current UTC midnight exactly.

### OKX crypto and TradFi

- Official references: [OKX V5 API](https://www.okx.com/docs-v5/en/) and [API change log](https://www.okx.com/docs-v5/log_en/). The combined USD/USDC spot-book migration does not authorize adding that book to the app's real-USD rows.
- Price: `wss://ws.okx.com/ws/v5/public` on standard TLS port 443, using `tickers` with the exact `instId`. The older port 8443 emitted a retirement notice during research and is not used or allowlisted.
- The monitor uses one OKX connection, with at most 100 subscription arguments per message. Every requested instrument must acknowledge subscription within 10 seconds; rejection/incomplete ACK closes the connection for normal backoff. Heartbeats send raw text `ping`, not a JSON string; raw `pong` is transport activity, not a quote. Idle timeout is 25 seconds. Quiet products do not act as shared-socket sentinels.
- Tickers require matching channel/argument/data identities, a positive `last`, and a valid millisecond `ts`. Current-price fallback is `https://www.okx.com/api/v5/market/ticker?instId={instId}`; it retains `marketSource: "okx"` and uses `source: "okxRest"`. REST freshness is bounded by the exchange timestamp, not merely response arrival.
- UTC open: `/api/v5/market/candles?instId={instId}&bar=1Dutc&limit=2`; accept only the positive open of the candle exactly at current UTC midnight. Do not use rolling `open24h`, UTC+8 `1D`, an underlying asset price, or another exchange's open.
- The native allowlist retains only the existing OKX public HTTPS and WSS hosts. The client needs no key.

The 2026-11-17 catalog snapshot passed 300 crypto USDT spots, 290 crypto perpetuals, 226 equity/ETF/index perpetuals and 9 commodity perpetuals. No forex/bond instruments passed that snapshot's live filters. These counts are evidence, not constants or a promise of future availability; those classes appear only when the official catalog supplies qualifying products.

### Bitget forex CFDs

The [CFD market endpoints](https://www.bitget.com/docs/catalog/cfd-market/cfd-market) accepted anonymous GET requests in December 2026. The reference lists UTA read-only permission, so check anonymous availability again if the provider changes its policies. The app uses only `https://api.bitget.com/api/v3/cfd/market/` and never accesses Bitget account or trading endpoints. [Instrument suffixes](https://www.bitget.com/legacy-docs/uta/cfd/cfd-trading-guide) identify different trading modes.

- The monitor polls `tickers` every five seconds only while a verified Bitget pair is selected. One pair uses its exact symbol. Multiple pairs share one request and only exact matches are accepted. The chart polls its own selected pair. Requests have an eight-second timeout, abort on product changes and observe rate-limit cooldowns.
- Price is `bid1`. Use `quoteTime` for exchange time and cap freshness at that timestamp. Out-of-order snapshots cannot replace newer prices. No conversion through a stablecoin or another venue is performed.
- Both the monitor and chart treat a Bitget forex quote as fresh through the earlier of `receivedAt + 90 seconds` and `last accepted bid response for this pair + 12 seconds`. An unchanged quote time can renew the second deadline only. Errors, timeouts, missing pairs, invalid bids and older snapshots renew neither deadline. Confirmation is local to the session and leaves the quote timestamps and UTC-day calculation intact.
- The monitor distinguishes a confirmed quotation break from stale data. Require a valid bid for the exact subscribed pair, stamped within five minutes before the expected close or at the cutoff, and accepted from the public feed within the past 12 seconds. Each successful poll can renew that confirmation only up to the next open. A missing symbol, failed request, invalid bid or earlier timestamp cannot renew it. Leave the original exchange and receipt timestamps intact. This changes watchlist presentation only. The separate chart guide retains its own freshness checks.
- The [public ticker](https://www.bitget.com/docs/catalog/cfd-market/cfd-market) has no session flag. For standard forex pairs, [Bitget's quotation cutoff](https://www.bitget.com/support/articles/12560603866634) is two minutes before server midnight Monday through Thursday and three on Friday. Quotation resumes at the next session's midnight. Use 17:00 in New York for the rollover and calculate the two endpoints independently across the [spring](https://www.bitget.com/support/articles/12560603859738) and [autumn](https://www.bitget.com/es/support/articles/12560603899138) clock changes. For example, USD/CNH closes on Friday at 21:57 UTC in winter and reopens Sunday at 22:00 UTC. Both events occur one hour earlier in summer.
- `src-tauri/src/market/forex.rs` also accounts for pairs with shorter sessions or no weekday break. These schedules use the [special quotation times](https://www.bitget.com/es/support/articles/12560603899138) and observed public bid candles. September and December samples show different seasonal behavior for some regional pairs. The [December 2026 holiday notice](https://www.bitget.com/support/articles/12560603902528) supplies the dated exceptions through January 1, 2027. New holidays, unscheduled closures or changes to these hours require fresh evidence. Outside the recognized intervals the usual stale checks apply.
- [Bitget's displayed change can follow a different timezone](https://www.bitget.com/support/articles/12560603883388). Read the exact UTC-midnight open from `history-candlestick?symbol=…&interval=1d&side=buy&limit=2`. The daily-open queue starts at most three new Bitget requests per second. With no current-day quote or open the change remains unavailable.
- Live checks against wide-spread pairs confirmed `side=buy` matches `bid1`. Five fields give timestamp in milliseconds, open, high, low and close. No volume is published. The end-only cursor crosses weekends. Each intraday page requests up to 100 bars and the daily page requests 90. The one-year preset uses daily bars.

### Eastmoney Dow index and DIA

The [cash index and ETF decision](DECISIONS.md#dow-index-and-dia-from-eastmoney-2026-12-31) approves two fixed website mappings. Search terms such as DJI, Dow Jones and 道指 are display aliases only. A local allowlist supplies both products even without a successful crypto catalog refresh. Neither participates in automatic venue selection.

| Public listing | Wire symbol | Product ID | Class and unit |
| --- | --- | --- | --- |
| [Dow Jones Industrial Average](https://quote.eastmoney.com/gb/zsdjia.html) | `100.DJIA` | `DJIA-INDEX` | `index`, points, two decimals |
| [SPDR Dow Jones Industrial Average ETF Trust](https://quote.eastmoney.com/us/DIA.html) | `107.DIA` | `DIA-ETF` | `etf`, USD, three decimals, shares |

The two Eastmoney web endpoints accepted unauthenticated HTTPS requests from the native client on December 30 and 31, 2026, local time. Use no cookies, credentials or browser network permissions. These are website interfaces without a documented stability or latency guarantee. Show the delayed label even when the request is fresh. A failed request never triggers a switch to another provider.

- The monitor's US lamp uses the [NYSE regular session calendar](https://www.nyse.com/trade/hours-calendars) independently of quote subscriptions. In New York the regular session runs from 09:30 inclusive to 16:00 exclusive, ending at 13:00 on scheduled short days. The calendar covers published dates through 2029 and projects recurring rules thereafter. The lamp cannot detect unscheduled halts. Its exact boundaries are independent of the delayed quote rules below.
- A separate task per window polls the selected subset via [the quote endpoint](https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=100.DJIA,107.DIA&fields=f2,f12,f13,f17,f124) every 15 seconds, with an eight-second timeout. Match both market number `f13` and code `f12`, and reject duplicate or malformed rows independently. With `fltt=2` use `f2` as last price, `f124` as event time in Unix seconds, and `f17` as the regular-session open only when that event falls on the current UTC day. The regular US session lies within one UTC day. Never use the provider's previous-close percentage or extended hours.
- Require a valid New York regular-session timestamp no more than five seconds ahead. The active quote is usable for a maximum of 20 minutes of source lag and 35 seconds since the last successful confirmation. Older timestamps cannot replace newer ones. The delay tolerance is a guard against frozen data, not a statement of feed latency. Respect the client's 403 and 429 cooldowns independently of other markets.
- Follow the [NYSE calendar](https://www.nyse.com/trade/hours-calendars) in `America/New_York`, including [2025–27 holidays and short sessions](https://ir.theice.com/press/news-details/2024/NYSE-Group-Announces-2025-2026-and-2027-Holiday-and-Early-Closings-Calendar/default.aspx). A close within five minutes of the scheduled cutoff can confirm a break until the next regular open plus 20 minutes, subject to renewed confirmation within 150 seconds. New regular quotes supersede the break immediately. Poll every two minutes when all selected Eastmoney rows confirm a break. A failed request cannot renew it. Future extraordinary closures require calendar updates.
- Fetch unadjusted candles with `fqt=0` and validate the returned market and symbol. Minute labels are UTC+8 closing times. Subtract the interval after converting to UTC. On the 09:30 New York index bar alone, include the reported open in the high/low envelope when the source's range excludes it. Do not expose constituent turnover as index volume. Preserve DIA share counts. Daily dates are trading dates at 00:00 UTC. The weekly date of the last session maps to that week's Monday at 00:00 UTC.
- One-minute requests return only the most recent session even with an older cutoff. Keep up to 390 initial rows. Other intraday intervals also have rolling limits. A depleted intraday cursor cannot prove an instrument's inception. On date-based paging load an overlapping session then trim by exclusive UTC opening time. The 2026-12-29 sample had 9,244 DJIA daily rows from 1990-04-25 and 5,531 DIA rows from 2005-01-03. Coverage can change.
- The chart uses reported snapshots for OHLC, without creating candles from delayed ticks. Refresh the recent page every 30 seconds while active or every two minutes during confirmed breaks. Suppress the live countdown. For minute replay and pattern matches, a successor bar or the provider timestamp must confirm the close. Allow the final timestamp tolerance on a confirmed break.

## Chart symbol details

The chart-only `fetch_asset_info` command accepts the same validated product and venue as the pinned chart feed, plus a flag for an optional business profile. Statistics never enter the price feed, UTC-day change, candle history, replay or order simulation. The chart delays a new read by 150 ms when cycling, shares in-flight requests and caches up to 64 results in memory for five minutes by venue, product ID and exact instrument. Failures allow a manual retry and a one-minute automatic retry while visible. Hiding the panel or window, switching products or entering replay invalidates pending display updates.

- [Coinbase](https://www.coinbase.com/price/bitcoin) uses `api.coinbase.com/v2/assets/search` with USD base. Require a single listed record with matching symbol, base and currency. Read market capitalization, circulating supply and platform rank when available.
- [OKX](https://www.okx.com/price/bitcoin-btc) uses its public website's `/priapi/v5/rubik/public/coin-info` and `/priapi/v3/growth/price/currency-detail`. Check the underlying coin, listed page, token and exact USDT spot identity before accepting the USD value or a short Chinese introduction. Neither a same-name DEX token nor fully diluted valuation qualifies. Supply and ranking can be available independently. Show retrieval time for crypto statistics without a provider timestamp.
- For verified US company listings only, [Eastmoney](https://quote.eastmoney.com/us/NVDA.html) supplies delayed dollar market cap via the existing `ulist.np/get` service. The venue-specific mapping in `equity_info.rs` binds the contract to a Nasdaq or NYSE security, including aliases. Reject mismatched or multiple rows, missing or nonpositive `f20` and `f124` timestamps in the future or older than seven days. Display the quote timestamp. If a local company summary is absent, the optional [US company directory](https://emweb.eastmoney.com/PC_USF10/pages/index.html?code=NVDA&color=w&type=web) on `datacenter.eastmoney.com` supplies an industry and an optional business sentence from `RPT_USF10_INFO_ORGPROFILE`. Verify the ticker and exchange suffix again. Directory failure leaves the market cap intact.

These public website responses can change or be rate limited. Leave missing data unavailable. Never estimate a market cap from the contract price. The US stock mapping excludes funds and ambiguous listings, including the Gate ANTA contract. The WebView renders plain text only and retains local descriptions offline.

## Historical candlestick viewer

Activating a venue-specific row opens the chart on the selected exchange, including before the first quote arrives. An automatic row uses its current `DisplayQuote.marketSource`. The chart keeps that source through interval changes. A venue whose directory confirmed delisting has no active history source.

The initial snapshot and recent repairs normally retain up to 240 native rows, with smaller Bitget pages and a full first Eastmoney minute session. All results are sorted oldest to newest. The interval picker uses the frozen exchange's supported periods. The following table gives the exact request tokens for the app's minute, hour, day and week choices.

| Active `marketSource` | Exact product | Endpoint | Supported periods and request tokens |
| --- | --- | --- | --- |
| `coinbase` | Validated real-USD crypto spot ID | `/products/{productId}/candles` | Native 1m, 5m, 15m, 1h, 6h, 1d use `60`, `300`, `900`, `3600`, `21600`, `86400` seconds. Aggregated 30m, 4h, 1w use `900`, `3600`, `86400`. |
| `bybit` | Exact cataloged stock-related USDT perpetual symbol | `/v5/market/kline?category=linear` | `1`, `3`, `5`, `15`, `30`, `60`, `120`, `240`, `360`, `720` minutes, `D`, `W` |
| `gate` | Exact cataloged stock-related USDT perpetual contract | `/api/v4/futures/usdt/candlesticks` | `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `8h`, `1d`, `1w` |
| `okx` | Exact cataloged crypto USDT spot or crypto/TradFi USDT perpetual `instId` | `/api/v5/market/history-candles` (older), `/api/v5/market/candles` (recent) | `1m`, `3m`, `5m`, `15m`, `30m`, `1H`, `2H`, `4H`, `6Hutc`, `12Hutc`, `1Dutc`, `1Wutc` |
| `bitget` | Exact forex CFD `symbol` | `/api/v3/cfd/market/history-candlestick` with `side=buy` | `1m`, `15m`, `1h`, `4h`, `1d` |
| `eastmoney` | `100.DJIA` or `107.DIA` | `https://push2his.eastmoney.com/api/qt/stock/kline/get` | `klt` values `1`, `5`, `15`, `30`, `101` (day), `102` (week) |

Weeks start Monday at 00:00 UTC. Gate's natural week token is `1w`. The chart's display offset affects time labels and the clock. History requests and live rollover use the exchange's UTC buckets at every display offset. [Coinbase product candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles), [Bybit Kline](https://bybit-exchange.github.io/docs/v5/market/kline), [Gate futures candlesticks](https://www.gate.com/docs/developers/apiv4/en/futures/#futures-market-k-line-chart), [OKX candlestick history](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-get-candlesticks-history).

Coinbase 30-minute, four-hour and weekly candles combine the same product's 15-minute, hourly and daily rows, respectively. The first observed open, highest high, lowest low and last observed close form each bucket. Source timestamps are validated, deduplicated and sorted before aggregation. A bucket with no source rows stays empty. The latest bucket includes available prices through the request time and is revised by the same calculation on refresh. A 240-row snapshot yields up to 120 half-hour, 60 four-hour or 34 weekly candles. Older 300-row queries yield up to 150, 75 or 42 respectively. Both ends of an older page align to whole output buckets so pagination cannot split a historical candle.

The volume histogram and legend use the optional `Candle.volume`. Coinbase spot and Bybit linear USDT instruments report base quantity in the sixth array field. Gate futures report the number of contracts in `v`, labelled 张. OKX spot uses the sixth field `vol`. All OKX USDT swaps use the seventh field `volCcy` for the quantity of the underlying asset. The chart labels both OKX market types with the underlying symbol. [Coinbase candle fields](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) · [Bybit kline fields and units](https://bybit-exchange.github.io/docs/v5/market/kline) · [Gate futures candle schema](https://github.com/gateio/gateapi-python/blob/master/docs/FuturesCandlestick.md) · [OKX candle fields and units](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-get-candlesticks)

[OKX changed the face value of several contracts](https://www.okx.com/zh-hans/help/adjustment-of-face-value-for-usdt-margined-perpetual-swap-futures-trading). Raw swap `vol` counts contracts whose sizes can change. Volume in underlying units remains comparable. Use `volCcy` for every supported OKX perpetual class at every intraday and daily resolution. Never infer amounts from prices, apply historical multipliers or substitute contract counts.

For all OKX perpetual weeks retain the exchange's `1Wutc` timestamps and OHLC. The [weekly endpoint](https://www.okx.com/api/v5/market/history-candles?instId=ETH-USDT-SWAP&bar=1Wutc&after=1584316800000&limit=1) can disagree with the [same instrument's seven days](https://www.okx.com/api/v5/market/history-candles?instId=ETH-USDT-SWAP&bar=1Dutc&after=1584316800000&limit=7). Ignore the exchange's weekly quantity and sum UTC daily `volCcy` from Monday through Sunday. The current week includes today. Shorten the listing week only when the daily history origin is confirmed. Leave a week's volume blank on gaps, missing quantities or a failed historical daily request. Retain verified prices and propagate cancellation and rate limits. Do not cache incomplete weekly pages.

One daily loader serves the whole weekly history page and reuses closed daily ranges. The native weekly live refresh requests at most 34 weeks, fitting within one 240-day snapshot for continuous listings. A failed live request leaves the preceding snapshot in place. SQLite isolates OKX perpetual bars and coverage under the internal `volCcy:v2:` prefix. The four-part IPC identity stays unchanged. Both ends of the IndexedDB v1 import skip old contract-count pages while advancing the migration checkpoint. Compatible caches remain readable. Old swap records are left intact and the chart refreshes visited ranges automatically.

Zero is a valid reported quantity. A candle without a usable quantity has no volume readout or bar. Bitget bid candles and DJIA have no usable volume. DIA reports shares. Coinbase aggregation sums the deduplicated source rows when every contributing row supplies a quantity and the sum is finite. Live price ticks retain the volume from the last candle snapshot. The next same-source candle refresh can update volume even when OHLC prices are unchanged.

On 2026-11-24 the compiled chart loader ran under the production CSP in headless Chromium. For Coinbase BTC-USD, two adjoining pages returned 60 + 60 four-hour candles and 34 + 34 weekly candles with aligned, non-overlapping timestamps. The catalog-selected AAL perpetual returned 19 weekly candles on Bybit and 22 on Gate, and OKX BTC-USDT spot returned 240. All observed weekly candles opened Monday at 00:00 UTC.

Coinbase arrays are interpreted as `[time, low, high, open, close, volume]`; Bybit and Gate fields follow their own official schemas. OKX rows contain exactly nine fields `[ts, open, high, low, close, vol, volCcy, volCcyQuote, confirm]`, with `confirm` equal to `0` or `1`. Ordinary OKX trade requests omit the adjustment parameter. Only [pre-listing reference requests](#okx-tradfi-reference-history) use `adjust=forward`. Every normalized row must have a safe positive timestamp and finite positive OHLC values with `high >= max(open, close)` and `low <= min(open, close)`. Duplicate timestamps keep the first valid provider row, out-of-window rows are discarded, and an otherwise non-empty response containing no valid candle is treated as malformed. Genuine empty/sparse history remains empty/sparse: do not synthesize candles, interpolate prices, or fill exchange gaps.

The chart loader accepts an optional exclusive `before` timestamp in milliseconds. The initial page ends at request time. An older page ends one millisecond before the cursor, rounded down to the output bucket start first for Coinbase aggregates. Coinbase receives ISO `start`/`end` and Gate receives second-based `from`/`to`. Their `nextBefore` is the scanned range start, including for empty windows. Bybit receives only millisecond `end` and `limit=1000` for older pages, with no lower `start`. OKX receives exclusive `after=endAt+1` and `limit=300` for older pages. Bitget receives `endTime=endAt+1` and a limit of 100 intraday or 90 daily candles. Eastmoney accepts a date cutoff. For intraday requests the client includes the overlapping session and filters by exclusive UTC bar start. All four end-only sources use the oldest returned candle as `nextBefore`. A valid empty older-history list sets `historyComplete: true` for the series queried. With [OKX TradFi reference history](#okx-tradfi-reference-history) enabled, the chart continues from the trading boundary into the reference series. A short nonempty page or an empty recent-candle page leaves the history origin unknown. Rows at or after the exclusive boundary are excluded and prepends deduplicate against loaded history.

For backward pagination, the chart uses windows of up to 300 rows for [Coinbase](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) and 1,000 for [Gate](https://www.gate.com/docs/developers/apiv4/en/futures/#futures-market-k-line-chart). End-only requests use up to 1,000 on [Bybit](https://bybit-exchange.github.io/docs/v5/market/kline) and 300 on [OKX](https://www.okx.com/docs-v5/en/#rest-api-market-data-get-candlesticks-history). [Bitget CFD](https://www.bitget.com/docs/catalog/cfd-market/cfd-market) keeps the existing 100 intraday and 90 daily limits. [Eastmoney](#eastmoney-dow-index-and-dia) retains up to 390 bars for one-minute history and up to 240 for other periods, after trimming any overlap. These are application page sizes, independent of the total history available.

SQLite stores closed candles under the exact source, venue symbol, product ID and interval. Values cover a half-open time range. An overlapping cached range can supply only the portion strictly before the new cursor, so advancing the latest candle by one period need not invalidate the rest of the cache. The latest page always comes from the exchange. Its newest candle is excluded from storage. A cached record has no origin proof or retry state. Inconsistent timestamps, invalid OHLC or volume, failed transactions and slow storage fall back to normal same-source queries. No expiry or row-count cleanup runs. Rust merges overlapping or adjacent verified intervals without filling gaps. The newest saved version of a bar wins, with fresh exchange data taking priority over imports on a tie. A query returns at most 1,000 older candles per page. The first candle's actual opening time is the next exclusive cursor. If a write fails, the chart keeps the loaded history and can still read previously stored ranges.

The chart uses one `createCandleHistoryLoader` per frozen selection/interval. Coinbase/Gate origin metadata is queried lazily on the first empty page. Nonempty pages, including short pages, are delivered without starting that probe, so usable candles do not wait for an origin lookup. Coinbase requires exact-product `/trades?after=2&limit=1` to return trade ID 1 with a valid timestamp and `/trades?after=1&limit=1` to be empty; Gate requires `/contracts/{exactSymbol}` with matching `name` and a valid `create_time`. Scanning through that timestamp's interval bucket establishes a conservative query lower bound. Future/invalid metadata or metadata contradicted by any older observed candle cannot establish origin. This is a boundary for the source's available candles, not a promise of a complete exchange archive. Provider references: [Coinbase trades](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-trades), [Coinbase pagination](https://docs.cdp.coinbase.com/exchange/rest-api/pagination), [Bybit Kline](https://bybit-exchange.github.io/docs/v5/market/kline), [Gate contract metadata](https://www.gate.com/docs/developers/apiv4/en/#get-a-single-contract).

Origin probes share the serial loader and are cached once; failed probes preserve the successful candle page and remain unknown until a new selection/reload. HTTP 429/403 additionally return a one-time `olderRetryAfterMs` so navigation pauses all older requests for 60 seconds/10 minutes instead of retrying during a metadata limit. The actual chart loader rejects partially malformed candle pages without advancing its cursor; the earlier array-returning helper keeps its existing normalization behavior. Metadata never supplies synthetic OHLC candles.

The viewport defaults/resets to the newest 120 available candles. Zoom-out or pan past the loaded range triggers only the older pages needed for that requested range, with one request at a time and at most four pages per batch. Page sizes govern individual requests. There is no application limit on the total number of candles for the selected market and interval. Each page is delivered progressively. A batch can continue after four productive pages. A network page must reach its output capacity and advance the cursor. A cached range must add real candles and advance the cursor. The 500ms network batch interval includes fetch time. A fully local batch yields without the network delay. The chart offers “继续加载” when a sparse/empty batch leaves more range to query, after a retriable older-page failure, or when the initial range is empty. Failure keeps existing candles and the failed cursor. Confirmed completion or reaching the earliest supported query time stops loading with an explicit status. An empty bounded window alone is insufficient. Reset, reverse navigation, return-to-latest and cancellation revoke obsolete queued demand, and a late page must preserve the newer navigation choice.

The chart permits blank pan margins at both ends while retaining one complete real candle slot and the same horizontal scale. A time-axis “历史起点” flag appears only for the confirmed earliest retained candle when visible; ordinary page boundaries have no flag. Confirmed completion stops demand/prefetch and removes the continue button. Neither margin contains synthetic candles. The right margin projects time by the selected interval for axis ticks, the crosshair and drawing anchors. The left margin has no time labels. Failed/nonadvancing demand responses and unfinished batches containing sparse/empty pages pause automatic demand until explicit continuation or a retreat/reset into loaded data, preventing repeated held-pointer events from retrying the same cursor at WebView frame rate. Fully productive batches use the paced continuation above instead of that pause.

The selected chart also preloads two viewport widths before the visible left edge: `ceil(viewport.count × 2)` clamped to 480–1,920 candles, filled by whole pages. Prefetch begins after 250ms and includes request time in the next 250ms interval. A cached page can proceed immediately. History requests remain serial and prioritize demand. No other intervals, products, or sources are prefetched. An empty/nonadvancing page, failure, or four insufficient sparse pages pauses speculation; full productive pages do not consume that sparse-page budget, and a successful demand page can resume it. Background failures leave the chart quiet and usable; if the user subsequently requests unavailable history, the normal demand/retry path applies. HTTP 429/403 impose a conservative 60-second/10-minute cooldown for older requests in the current navigation instance, with no automatic retry. This is not a shared provider/IP limiter: a deliberate interval/reopen reload creates a new instance, and main feeds/other applications retain their own behavior.

Official limits checked on 2026-09-08: [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/rest-api/rate-limits) public REST allows 10 requests/second/IP (15 burst); [Bybit](https://bybit-exchange.github.io/docs/v5/rate-limit) documents 600 HTTP requests/5 seconds/IP and at least a 10-minute wait after a frequency-related 403; [Gate](https://www.gate.com/docs/developers/apiv4/en/#frequency-limit-rule) public endpoints, including candlesticks, allow 200 requests/10 seconds per endpoint/IP. The modest paced buffer leaves headroom rather than treating these shared quotas as exclusively available to the chart. Provider limits and access policies can change.

`kraken`, `bitstamp`, `bitfinex`, and a missing current source are deliberately unsupported in this basic slice. The chart must state that limitation and must not fall back to Coinbase or another exchange. Requests use fixed native endpoints, an eight-second deadline, per-request cancellation and a latest-request revision guard so hiding the chart, changing interval/product, or receiving a newer selection prevents stale data from drawing.

### OKX TradFi reference history

The [NVDA perpetual](https://www.okx.com/zh-hans/help/okx-to-list-perpetual-futures-for-selected-equities) opened on 2026-03-04 at 07:00 UTC. The [documented V5 historical candles](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-get-candlesticks-history) end at the trading history boundary, including when `adjust=forward` is set. The same boundary was observed for the index and mark price histories. The [OKX chart](https://www.okx.com/zh-hans/trade-swap/nvda-usdt-swap) also uses a separate, anonymously readable [combined history endpoint](https://www.okx.com/priapi/v5/market/tradfi-combined-history-candles?instId=NVDA-USDT-SWAP&after=1772582400000&bar=1Dutc&limit=5&adjust=forward). It is a website interface outside the documented public V5 API. The app uses its normal market HTTP client without cookies, credentials or an exchange-specific signature.

For a validated OKX TradFi USDT perpetual, wait for an empty, complete regular page queried immediately before the oldest observed trade bar. With the setting enabled, pass that exclusive cursor to the same chart-only native command using kind `reference`. Use the exact instrument ID, the usual OKX interval, `after`, `limit=300` and `adjust=forward`. Accept closed reference OHLC rows only with three empty quantity strings. Retain the observed session timestamps, which can differ from the contract grid intraday. Weekly rows must start on UTC Monday. Skip gaps, keep the real listing bucket intact and continue to the next exclusive cursor until a valid empty reference result. The daily loader used to compute weekly traded volume always stops at the actual daily contract origin.

On 2026-12-29 the NVDA daily reference series had 4,903 strictly ordered, positive OHLC rows across 17 nonempty pages, from 2006-09-01 through 2026-03-02. The next older page was empty. The final pre-listing calendar day was absent. Keep that gap. AAPL, TSLA, MSFT, AMZN, SPY and QQQ also returned pre-listing bars. XAU and XAG returned empty pages at their respective listing boundaries. Coverage can change. Recheck both sides of the NVDA boundary with `cargo test --locked --manifest-path src-tauri/Cargo.toml live_okx_reference_boundary -- --ignored` when needed.

### Current-price guide

While the selected chart is visible, `ChartCurrentPrice` requests only that exchange and product. Coinbase, Bybit, Gate and OKX use one WebSocket with the existing parsers and reconnect behavior. Bitget uses HTTPS polling with the exact `symbol`. [Eastmoney](#eastmoney-dow-index-and-dia) uses a separate delayed quote poller and the snapshot rules below. The chart operates independently of the main window's `PriceFeed`. The chart and monitor share a native HTTPS client and the same protocol implementations.

For sources with a WebSocket, REST quotes cover cold start, missing quotes and quotes older than 12 seconds. Bitget uses REST for every update. For these five sources, REST requests are serial, at least five seconds apart, with an eight-second timeout. HTTP 429/403 pause REST requests for 60 seconds/10 minutes in that quote instance while any WebSocket updates remain usable. OKX application codes `50011` and `50040`, even inside HTTP 200, also pause chart quote fallback for 60 seconds. Candle parsing translates them to the existing 429 handling for history/recent-page cooldowns. The native quote selector keeps healthy WebSockets ahead of REST and preserves stale last values explicitly. Coinbase REST continues to use the payload's last-trade time for freshness. Invalid, wrong-product and older event data cannot replace an accepted newer quote from the same transport.

Interval changes retain the quote subscription but replace the candle synchronizer. Product/source changes, failed history initialization, hiding and closing stop both, abort pending REST and invalidate old responses. A new visible session starts a fresh subscription/fallback cycle.

For sources other than Eastmoney, `ChartLiveCandles` applies only fresh exact-product/source quotes whose event time belongs to the established last candle's bucket and is no older than the accepted snapshot/live watermark. It preserves open, updates close and observed high/low, and derives the guide from that same close. It never writes a new-minute quote into an old candle or creates a candle from a ticker snapshot.

`fetchRecentCandleHistory` uses the same bounded interval endpoints and strict row validation, without origin probes. For those same live sources, the visible synchronizer refreshes real recent OHLC on rollover, recovery and every 30 seconds. It keeps a single flight, at least five seconds between starts, an eight-second timeout and 429/403 cooldowns of 60 seconds/10 minutes. Newer quotes received during a request are replayed into matching returned buckets before display. Missing buckets stay missing until the source returns them. While a new bucket is pending, the guide stays at the last actual close with “同步 K 线…”. Failures retain existing candles. These recent-page requests are separate from older-page navigation and never advance its cursor or establish history origin.

On Eastmoney, the last reported candle sets the price guide. Delayed tickers cannot change OHLC. Local time ahead of the provider does not trigger rollover. Recent history refreshes every 30 seconds while active and every two minutes on a confirmed break, with at least 15 seconds between request starts.

The line is hidden until both valid history scale and a valid quote exist. Off-scale historical views use an axis-edge arrow; stale values use an explicit gray “报价滞后” label. This corrects the first guide implementation, whose independently streaming line could diverge from a frozen last candle.

## Selection and stale behavior

Venue-specific rows accept WebSocket quotes and supported REST fallback from their selected exchange. If only another venue has a fresh quote, the pinned row retains its own stale quote or displays a dash. Automatic rows apply this order:

1. Its preferred primary WebSocket within 5 seconds: Coinbase for USD spot, Bybit when available, otherwise OKX when available.
2. The newest supported WebSocket quote within 12 seconds.
3. The newest supported Coinbase/Bybit/Gate/OKX REST quote within 12 seconds. [Bitget forex](#bitget-forex-cfds) and [Eastmoney](#eastmoney-dow-index-and-dia) stay pinned and apply their own freshness limits.
4. Otherwise preserve the newest last quote and mark it stale.

A Gate-only product naturally begins at step 2. REST must never temporarily outrank a healthy real-time socket. A confirmed Bitget or Eastmoney break sets `marketClosed` on the row and excludes it from active-market health. All rows closed yields `closed` in the native snapshot. The left lamp counts each non-stale quote as usable, including confirmed closing prices. It displays LIVE for a full set or PART for a partial set and uses the native connection state when no prices are available. The separate US session indicator reads the calendar only. With at least one active product, `live` requires every active product to have a fresh price. Otherwise the status is `partial`, `reconnecting`, `connecting` or `offline` according to product and source state.

Source freshness is measured with `receivedAt`. UTC-day membership is measured with exchange event time `exchangeAt`; local time zones and network delay must not choose the day. A Bitfinex trade snapshot deliberately uses its trade MTS as freshness rather than the new connection's receipt time, so an old snapshot cannot masquerade as a current tick.

## Failure handling

- Socket handshake timeout: 12 seconds.
- Coinbase/Kraken transport idle timeout: 10 seconds; BTC/ETH ticker sentinel timeout: 20 seconds.
- Bitstamp/Bitfinex idle and BTC/ETH ticker sentinel timeout: 30 seconds.
- Bybit/Gate idle timeout: 35 seconds; stock-related products become stale and use REST rather than acting as shared-socket sentinels.
- OKX idle timeout: 25 seconds, with no product sentinels.
- Subscription ACK timeout for Bybit, Gate, Bitfinex and OKX: 10 seconds.
- Reconnect: jittered exponential delay starting near 500ms and capped at 30 seconds.
- Only subscribed BTC/USD and ETH/USD act as shared-socket ticker sentinels. An explicitly empty watchlist stops monitor subscriptions and quote polling until a product is added. A quiet custom product becomes stale or uses REST; it must not force every product's shared socket into a reconnect loop.
- Current-price fallback checks every 5 seconds and requests exact supported products only when no fresh WebSocket quote exists. A product with exact Bybit, Gate or OKX mappings can query its supported fallbacks independently.
- REST batches are capped at three concurrent requests across the requested source/product work; one product failure must not discard successful siblings.
- UTC-open requests have an 8-second abort deadline and per-product retry delay of roughly 2/4/8/16/32/60 seconds. Missing products re-enter a source-specific pending queue and retry even without another quote.
- REST UTC-open data is requested only for the source currently selected for each product. Do not prefetch every available source at startup; that creates unnecessary free-API bursts and unused cross-source state.
- UTC midnight invalidates the previous day's open immediately, including when no new ticker has arrived. Display `—` until a current-day same-source open exists.
- `setProducts` aborts old requests and uses a revision guard so removed products cannot be written back by late responses.
- The shared replay in `tests/market-replay.json` runs against both the original test-only TypeScript feed and the native Rust selector. The desktop runtime has no WebView market fallback.

## Adding or changing a source

Before production use:

1. Confirm with current official documentation that data is public, keyless, and belongs to an explicitly approved product/quote semantic. USD spot must remain true USD; OKX USDT spot and perpetuals require their separate identities and labels.
2. Verify the exact product/instrument catalog and product class; do not infer pair strings or aliases.
3. Test the native client on supported systems, including TLS, proxy behavior and the public subscription handshake.
4. Use fixed native endpoints and typed commands. Keep WebView connections local.
5. Define exchange timestamps, heartbeat/ACK behavior, stale thresholds, and reconnect semantics.
6. Define a same-source UTC-day open or explicitly show `—`; never borrow another exchange or underlying's open.
7. Add parser, malformed-message, source-selection, timeout/reconnect, UTC rollover, mapping, and persistence-refresh tests.
8. Recheck provider licensing and regional eligibility before commercial redistribution.
