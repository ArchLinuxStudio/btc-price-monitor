# Product icon coverage

Artwork pass completed 2026-11-16. Coverage uses the Coinbase/Bybit/Gate catalog snapshot fetched on 2026-11-15; all three providers were available. This is an observed snapshot, not a promise that future listings already have artwork.

| Supported category | Verified artwork | Catalog total | Missing |
| --- | ---: | ---: | ---: |
| Coinbase real-USD crypto | 404 | 404 | 0 |
| Stock/company/fund-related USDT perpetual | 364 | 473 | 109 |

The generated catalog also retains verified artwork for currently inactive/preloaded identities. These extra mappings do not make those products selectable. MU.P uses the Micron mark; fund products use verified fund/issuer marks; cryptocurrency identity is checked against Coinbase currency UUIDs. No generated name tile is counted as a logo.

## OKX integration snapshot

The separate OKX catalog captured on 2026-11-17 was audited with the runtime icon lookup during the 2026-11-22 integration. It is not included in the earlier Coinbase/Bybit/Gate totals above; equity identities may overlap across providers, so these tables must not be added together as unique-product counts.

| OKX category | Verified artwork | Catalog total | Missing |
| --- | ---: | ---: | ---: |
| Crypto USDT spot | 4 | 300 | 296 |
| Crypto USDT perpetual | 4 | 290 | 286 |
| Equity / ETF / index USDT perpetual | 186 | 226 | 40 |
| Commodity USDT perpetual | 0 | 9 | 9 |

BTC, ETH, SOL and XRP explicitly reuse their verified artwork for separate OKX crypto markets. Exact equity IDs reuse matching existing company/fund artwork. Other OKX products retain the circular code badge; no arbitrary ticker alias is treated as identity proof. There were no qualifying forex or bond products in this snapshot. Future coverage should be measured with `npm.cmd run icons:audit`; a source failure is distinct from an empty category. The optional local snapshot audit is `artifacts/okx-icon-audit.json`, which is ignored and not required for builds.

## Unresolved stock-related products

The following products retain the local code badge. A reliable matching image has not been added: some source services returned a generated name tile, some official sites did not expose a usable passive icon, and other regional/new listing identities still need verification. These are explicit coverage gaps, not completed artwork. No similarly named US company or crypto asset is substituted.

| Product | Catalog name | Additional evidence |
| --- | --- | --- |
| AGPU-USDT-PERP | Axe Compute Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| AKESO-USDT-PERP | AKESO · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| AMEC-USDT-PERP | AMEC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ANTA-USDT-PERP | ANTA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| BEIGENE-USDT-PERP | BEIGENE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| BIWIN-USDT-PERP | BIWIN · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| BLSH-USDT-PERP | BLSH · Gate USDT永续 | No passive official-site icon retrieved |
| BLUEFOCUS-USDT-PERP | BLUEFOCUS · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| BMNR-USDT-PERP | BitMine Immersion Technologies · USDT永续 | Identity-verified artwork not available in the bundled sources |
| BNC-USDT-PERP | CEA Industries Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| BOE-USDT-PERP | BOE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| BOT-USDT-PERP | Robostrategy Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| BSP-USDT-PERP | Bending Spoons SpA · USDT永续 | Identity-verified artwork not available in the bundled sources |
| BTDR-USDT-PERP | Bitdeer Technologies Group · USDT永续 | No passive official-site icon retrieved |
| BTGO-USDT-PERP | BTGO · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| BWET-USDT-PERP | BWET · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CCTC-USDT-PERP | CCTC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CIG-USDT-PERP | CIG · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CITIC-USDT-PERP | CITIC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CJS-USDT-PERP | CJS · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CMOC-USDT-PERP | CMOC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CONL-USDT-PERP | CONL · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CSOPSAMSUNG2L-USDT-PERP | CSOPSAMSUNG2L · Gate USDT永续 | No passive official-site icon retrieved |
| CSOPSKHYNIX2L-USDT-PERP | CSOPSKHYNIX2L · Gate USDT永续 | No passive official-site icon retrieved |
| CXMT-USDT-PERP | CXMT · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| CYPH-USDT-PERP | Cypherpunk Technologies Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| DANGOTE-USDT-PERP | DANGOTE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| DEEPTECH-USDT-PERP | DEEPTECH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| DEMINGLI-USDT-PERP | DEMINGLI · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| DFDVX-USDT-PERP | DFDVX · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| DRAM-USDT-PERP | DRAM · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| DSBJ-USDT-PERP | DSBJ · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| EOPTOLINK-USDT-PERP | EOPTOLINK · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| FENGHUA-USDT-PERP | FENGHUA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| FII-USDT-PERP | FII · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| FLY-USDT-PERP | Firefly Aerospace Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| FWDI-USDT-PERP | Forward Industries Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| GIGADEV-USDT-PERP | GIGADEV · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HANMI-USDT-PERP | HANMI · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HENGRUI-USDT-PERP | HENGRUI · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HHGRACE-USDT-PERP | HHGRACE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HPSP-USDT-PERP | HPSP · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HTGD-USDT-PERP | HTGD · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HUAGONGTECH-USDT-PERP | HUAGONGTECH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| HYGON-USDT-PERP | HYGON · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| IEIT-USDT-PERP | IEIT · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| INFQ-USDT-PERP | Infleqtion Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| INTW-USDT-PERP | INTW · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ITUB-USDT-PERP | ITUB · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| JMKE-USDT-PERP | JMKE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| JUNZHENG-USDT-PERP | JUNZHENG · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| JUSUNG-USDT-PERP | JUSUNG · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| KALSHI-USDT-PERP | KALSHI · Gate USDT永续 | No passive official-site icon retrieved |
| KBHLD-USDT-PERP | KBHLD · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| KBLAM-USDT-PERP | KBLAM · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| LAOPU-USDT-PERP | LAOPU · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| LETTALL-USDT-PERP | LETTALL · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| LONGSYS-USDT-PERP | LONGSYS · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| MSTU-USDT-PERP | MSTU · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| NAURA-USDT-PERP | NAURA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| PAYP-USDT-PERP | PAYP · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| PERIC-USDT-PERP | PERIC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| PURR-USDT-PERP | Hyperliquid Strategies Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| PUYA-USDT-PERP | PUYA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| QNT-USDT-PERP | Quantinuum · USDT永续 | Identity-verified artwork not available in the bundled sources |
| QNTX-USDT-PERP | QNTX · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| RAM-USDT-PERP | RAM · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SAMSUNGEM-USDT-PERP | SAMSUNGEM · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SBP-USDT-PERP | SBP · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SECZ-USDT-PERP | Securitize Corp · USDT永续 | Identity-verified artwork not available in the bundled sources |
| SHAZ-USDT-PERP | SharonAI Holdings Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| SHENHUA-USDT-PERP | SHENHUA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SHTECH-USDT-PERP | SHTECH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SINOCERA-USDT-PERP | SINOCERA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SKDD-USDT-PERP | SKDD · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SKSQUARE-USDT-PERP | SKSQUARE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SKUU-USDT-PERP | SKUU · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SNXX-USDT-PERP | SNXX · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SPCH-USDT-PERP | SPCH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SSPC-USDT-PERP | SSPC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| STRC-USDT-PERP | STRC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| SYTECH-USDT-PERP | SYTECH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TAIJI-USDT-PERP | TAIJI · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TAIYOYUDEN-USDT-PERP | TAIYOYUDEN · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TFME-USDT-PERP | TFME · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TONGGUAN-USDT-PERP | TONGGUAN · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TQQQX-USDT-PERP | TQQQX · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TRAHK-USDT-PERP | TRAHK · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TUNGSTEN-USDT-PERP | TUNGSTEN · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| TWDELTA-USDT-PERP | TWDELTA · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| UNIS-USDT-PERP | UNIS · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| USAR-USDT-PERP | USA Rare Earth Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| USDE-USDT-PERP | StablecoinX Inc · USDT永续 | Identity-verified artwork not available in the bundled sources |
| USDEX-USDT-PERP | USDEX · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| VCX-USDT-PERP | VCX · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| WANGSU-USDT-PERP | WANGSU · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| WUXIBIO-USDT-PERP | WUXIBIO · Gate USDT永续 | No passive official-site icon retrieved |
| XIECHUANG-USDT-PERP | XIECHUANG · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| XUNCE-USDT-PERP | XUNCE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| YANGTZE-USDT-PERP | YANGTZE · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| YJTECH-USDT-PERP | YJTECH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| YOFC-USDT-PERP | YOFC · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| YONGDING-USDT-PERP | YONGDING · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ZCSH-USDT-PERP | ZCSH · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ZHIPU-USDT-PERP | ZHIPU · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ZHIPUHKD-USDT-PERP | ZHIPUHKD · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ZHONGJI-USDT-PERP | ZHONGJI · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ZIJINMINING-USDT-PERP | ZIJINMINING · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |
| ZTT-USDT-PERP | ZTT · Gate USDT永续 | Identity-verified artwork not available in the bundled sources |

Reproduce with `npm.cmd run icons:audit -- artifacts/icon-coverage-2026-11-15/catalog.json` when that ignored snapshot is present, or run `npm.cmd run icons:audit` against live provider catalogs. The script reports provider availability separately. Source identity/image records are in the adjacent `*-sources.json` files.
