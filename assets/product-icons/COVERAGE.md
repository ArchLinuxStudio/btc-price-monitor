# Product icon coverage

The 2026-11-25 audit used Coinbase, Bybit, Gate and OKX instrument responses with the application's catalog filters and exact-ID icon lookup. All four exchanges responded. The combined directory contained 1,491 distinct product IDs, of which 1,486 had local artwork. Each product ID counts once across all its exchange listings.

| Market | With artwork | Selectable |
| --- | ---: | ---: |
| Coinbase real-USD crypto spot | 399 | 399 |
| OKX crypto USDT spot | 300 | 300 |
| OKX crypto USDT perpetual | 289 | 289 |
| Stock, ETF and index USDT perpetual across Bybit, Gate and OKX | 489 | 494 |
| OKX commodity USDT perpetual | 9 | 9 |

No qualifying forex or bond contracts appeared in this snapshot. The bundle includes 1,511 exact ID mappings to 1,274 distinct images. Some mappings identify inactive or preloaded products. A shared file can serve multiple verified markets.

## Reported products

| Product | Artwork and identity |
| --- | --- |
| OKBUSDT and OKBUSDT.P | OKX's own OKB artwork appears on its asset page and currency record. Both exact instrument IDs reference the same PNG. [OKX asset page](https://www.okx.com/price/okb-okb) |
| ANTUSDT.P | Bybit and Gate identify ANT as Anthropic. The new and earlier ANTHROPIC equity IDs use the same company mark. [Gate listing](https://www.gate.com/announcements/article/102881) |
| MUUSDT.P | Bybit, Gate and OKX list Micron Technology. The blue exchange-supplied mark replaces the previous wide black artwork in the 14px list. [OKX contract](https://www.okx.com/trade-swap/mu-usdt-swap) |

## Remaining code badges

| Product | Reason |
| --- | --- |
| ANTAUSDT.P | Bybit lists Antalpha Platform and Gate lists ANTA Sports (02020.HK). The watchlist distinguishes the two by exchange. Both show a code badge because the artwork catalog uses the shared product ID. [Bybit contract](https://www.bybit.com/trade/usdt/ANTAUSDT) / [Gate contract](https://www.gate.com/en-uk/futures/USDT/ANTA_USDT) |
| JP225USDT.P, KR200USDT.P, US100USDT.P, US500USDT.P | The retrieved exchange artwork consists of country flags or numbers. A distinct index mark has not been verified for these contracts. |

The source manifests record the underlying asset, origin and local file hash. Historical snapshots on 2026-11-15 and 2026-11-17 predated this expansion and had different listings. Run `npm.cmd run icons:audit` for a fresh catalog, or pass `artifacts/product-icons-2026-11-25/catalog.json` when the local snapshot is available. The audit groups both crypto spot quotes together; the table splits that group by quote currency.
