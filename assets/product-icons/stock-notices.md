# Company and fund artwork

The stock collection contains local company/issuer logos and real website favicons from the public LogoAPI collection, explicit official company websites, and Simple Icons. Source URLs, company/issuer identities, transformation descriptions and SHA-256 values for the exact local bytes are recorded in `stock-sources.json`. Original observations were made on 2026-11-15; the final company-domain pass was performed on 2026-11-16.

- LogoAPI source index: https://github.com/logoapi/logo-api and https://logoapi.sh . The source repository MIT notice is preserved in `LICENSE-logoapi.txt`. That software license is not represented as a grant to relicense third-party trademarks; logo/brand rights remain with their respective owners.
- Simple Icons 16.37.0 contributes the explicitly named regional/private company marks recorded in each source entry. Its original CC0 text is preserved in `LICENSE-simple-icons.md`. Those paths were inset into local circles, using the library's recorded brand colors.
- The current Oklo mark comes directly from the PNG icon declared by https://www.oklo.com/ . The earlier image-provider AltC predecessor mark was not reused.
- ETF images represent the named fund/issuer. Company logos identify the underlying company; the app's `.P` and USDT-perpetual labels continue to distinguish these contracts from direct share ownership.

SVG files are stripped of title/metadata/editor wrappers and checked for script/event/embedded/external-resource references. A service response containing one passive base64 PNG/JPEG/WebP favicon is stored as the original image bytes rather than retaining its SVG wrapper. Generated name tiles and text-only fallback responses are rejected and do not count toward coverage. Sources are resolved by explicit company/domain/fund identity, not by freely guessing other exchanges' symbols.

The entire collection is bundled locally, so no image service, account, API key or CSP extension is required at runtime. Third-party brand artwork retains its original copyright/trademark rights and is included solely for identification; the application's GPL license does not relicense these marks. Remaining unsupported or unconfirmed identities are recorded in `COVERAGE.md` and continue to use the normal local fallback.

VanEck issuer artwork (`stock-vaneck.svg`, shared by GDX/SMH) comes from https://commons.wikimedia.org/wiki/File:Vaneck.svg (source/author: VanEck Associates Corp.; PD-textlogo/public-domain notice, trademark rights retained). The SVG metadata/title/editor wrappers were removed; the paths were preserved. Official issuer identities were checked against https://www.vaneck.com/us/en/etf-mutual-fund-finder/etfs/. Original official-company ICO files are also retained as passive local images.
