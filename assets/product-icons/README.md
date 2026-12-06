# Local product icons

Quote rows, management, search and the chart legend use the same local images. Each mapping uses the full canonical product ID. Spot and perpetual products can share a file when their sources identify the same asset. Stock and ETF marks identify the company or fund issuer. Commodity contracts can carry the exchange's illustration of the underlying commodity.

## Collections and provenance

- `base-mappings.json`: the original curated SVG set from cryptocurrency-icons 0.18.1 and Simple Icons 16.37.0/11.15.0. Their original CC0 license files remain beside the assets. Legacy cryptocurrency-icons AMP was excluded because it depicts HyperSpace/Synereo, not Flexa Amp.
- `crypto-mappings.json`: Coinbase currency UUID-verified artwork, including the correct AMP mark. See `crypto-notices.md` and `crypto-sources.json` for identity metadata, source URLs and image rights. Original PNG/JPEG/WebP bytes are preserved.
- `okx-crypto-mappings.json` and `okx-tradfi-mappings.json` cover individually verified OKX instruments. Their corresponding `-sources.json` files record exchange identities, original image URLs or reused local artwork, and local file hashes. See [OKX artwork notices](okx-notices.md).
- `stock-mappings.json`: company and fund/issuer artwork with explicit source identities. See `stock-notices.md` and `stock-sources.json`.
- `gate-stock-mappings.json` uses the image attached to each named Gate stock contract. `gate-stock-sources.json` records the instrument, underlying, contract page, source image and file hashes.
- `us-stock-mappings.json`: additional explicit US-listed company/ADR images. See `us-stock-notices.md` and `us-stock-sources.json`.

The source collections retain their own copyright/trademark terms. The project's GPL license does not relicense third-party brand artwork. TradingView's category-aware presentation and Micron instrument page were consulted as references; no TradingView image server is used by this app.

Vendored SVG bytes are preserved across checkouts by `.gitattributes` so the recorded source hashes remain stable. Upstream blank-line indentation is retained; only trailing-whitespace checks are disabled for these SVG assets, not for application code or documentation.

## Updating and auditing

1. Add identity-verified local artwork and source records to the appropriate collection. Do not count a remote service's generated initials tile as a real logo, and do not guess identity from a ticker shared by several markets.
2. Run `npm.cmd run icons:generate` to regenerate `src/product-icon-catalog.ts`. The generator checks local paths and asset existence. The browser continues to use static ES modules without JSON imports or a bundler.
3. Run `npm.cmd run icons:audit` for live Coinbase/Bybit/Gate/OKX coverage, or `npm.cmd run icons:audit -- <catalog-snapshot.json>` to reproduce a saved observation. Provider availability is reported separately: a failed source is not an empty market. The audit uses the runtime icon lookup and separates crypto, equity, commodity, forex and bond perpetuals.
4. Run the focused product-icon/UI tests and frontend build. The build copies SVG/PNG/JPEG/WebP/ICO and license/notice files, including while watching existing files. Restart watch mode after adding new asset files.

`COVERAGE.md` records the latest observed catalog coverage and unresolved identities. Coverage changes when providers list or remove products; an unverified or new product keeps a deterministic local badge rather than receiving another asset's brand mark. Images never require a runtime service, API key, network permission or CSP expansion.
