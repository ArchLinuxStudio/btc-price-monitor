# Coinbase crypto artwork

Crypto images in this collection are local copies of the public asset images returned by Coinbase's own metadata API. They are not TradingView assets and do not require an image server, account or API key at runtime.

- Currency identities: `https://api.coinbase.com/v2/currencies/crypto`.
- Artwork metadata: `https://api.coinbase.com/v2/assets/search?filter=listed&limit=100`, its returned pagination links, and per-code `query` searches for missing entries.
- Each image is matched by Coinbase's exact currency `asset_id` UUID, not merely its ticker or a guessed image filename. `crypto-sources.json` records the canonical product ID, Coinbase UUID, code, name, returned image URL, original-file SHA-256 and size. This is especially relevant to ticker collisions such as Flexa's AMP versus the older HyperSpace/Synereo AMP mark.
- Files are copied unchanged from `dynamic-assets.coinbase.com` or the `asset-metadata-service-production.s3.amazonaws.com` URLs explicitly supplied by those metadata responses. PNG, WebP and JPEG are passive local artwork. No remote SVG/script or externally referenced resource is embedded.
- Metadata was observed on 2026-11-15. The recorded copyright/trademark rights remain with the respective asset projects and image owners; this repository makes no claim that Coinbase grants a separate open-source license for their artwork. Logos are included solely to identify the displayed asset. The application's GPL license does not relicense third-party brand marks.

Mappings are display-only. They do not add trading products, change supported exchanges, guess provider symbols, or turn a non-USD market into a USD market. The live Coinbase USD product catalog remains the authority for selectable real-USD crypto products; OKX's separately approved USDT products use its own official catalog. Additional Coinbase currency artwork is preloaded so an already-known image remains available if the supported catalog changes. Currency codes without identity-verified artwork retain the normal local initials fallback.
