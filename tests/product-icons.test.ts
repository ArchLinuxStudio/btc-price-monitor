import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { productIcon } from "../src/product-icons.js";
import { PRODUCT_ICON_FILES } from "../src/product-icon-catalog.js";

test("resolves local icons by exact product identity, independently of provider or display symbol", () => {
  const bitcoin = productIcon({ id: "BTC-USD", symbol: "BTC" });
  assert.ok(bitcoin.source?.startsWith("./product-icons/"));
  assert.equal(productIcon({ id: "BTC-USD", symbol: "XBT" }).source, bitcoin.source);
  assert.notEqual(productIcon({ id: "ETH-USD", symbol: "ETH" }).source, bitcoin.source);
  const nvidia = productIcon({ id: "NVDA-USDT-PERP", symbol: "NVDA.P" });
  assert.ok(nvidia.source);
  assert.equal(productIcon({ id: "NVDA-USD", symbol: "NVDA" }).source, null);
  assert.equal(productIcon({ id: "BTC-USDT-PERP", symbol: "BTC.P" }).source, null);
  assert.equal(productIcon({ id: "BTC-USDT", symbol: "BTC/USDT" }).source, bitcoin.source);
  assert.equal(productIcon({ id: "BTC-USDT-CRYPTO-PERP", symbol: "BTC.P" }).source, bitcoin.source);
  assert.equal(productIcon({ id: "BTC-USDT-COMMODITY-PERP", symbol: "BTC.P" }).source, null);
  // Upstream cryptocurrency-icons' AMP is HyperSpace/Synereo, not Coinbase's Amp.
  assert.notEqual(productIcon({ id: "AMP-USD", symbol: "AMP" }).source, "./product-icons/amp.svg");
});

test("covers Micron plus company, fund and crypto identities without crossing market classes", () => {
  for (const id of ["MU-USDT-PERP", "BRKB-USDT-PERP", "BABA-USDT-PERP", "QQQ-USDT-PERP", "SPY-USDT-PERP", "SHIB-USD", "PEPE-USD", "AMP-USD"]) {
    const icon = productIcon({ id, symbol: id.split("-")[0] });
    assert.ok(icon.source, `Missing real icon for ${id}`);
  }
  assert.equal(productIcon({ id: "MU-USD", symbol: "MU" }).source, null);
  assert.notEqual(productIcon({ id: "BTC-USD", symbol: "BTC" }).source,
    productIcon({ id: "IBIT-USDT-PERP", symbol: "IBIT.P" }).source);
});

test("shows verified OKB, Anthropic and Micron artwork for their listed markets", () => {
  const source = (id: string) => productIcon({ id, symbol: id.split("-")[0] }).source;
  assert.equal(source("OKB-USDT"), "./product-icons/okx-okb.png");
  assert.equal(source("OKB-USDT-CRYPTO-PERP"), source("OKB-USDT"));
  assert.equal(source("ANT-USDT-PERP"), "./product-icons/stock-anthropic.svg");
  assert.equal(source("ANTHROPIC-USDT-PERP"), source("ANT-USDT-PERP"));
  assert.equal(source("MU-USDT-PERP"), "./product-icons/okx-tradfi-mu.png");
  assert.ok(source("LINK-USDT"));
  assert.equal(source("LINK-USDT-CRYPTO-PERP"), source("LINK-USDT"));
  assert.ok(source("XAU-USDT-COMMODITY-PERP"));
  assert.equal(source("AKESO-USDT-PERP"), "./product-icons/gate-akeso.webp");
  assert.notEqual(source("USDE-USDT-PERP"), source("USDE-USDT"));
  // Bybit ANTA tracks Antalpha, while Gate ANTA tracks ANTA Sports.
  for (const id of ["ANTA-USDT-PERP", "OKB-USDT-PERP", "ANT-USDT-CRYPTO-PERP", "MU-USDT", "XAU-USDT-PERP"]) {
    assert.equal(source(id), null, id);
  }
});

test("unknown or untrusted identities get stable local initials with no image request", () => {
  const product = { id: "NEWCOIN-USD", symbol: "NEWCOIN" };
  const icon = productIcon(product);
  assert.equal(icon.source, null);
  assert.equal(icon.initials, "NE");
  assert.ok(Number.isInteger(icon.color) && icon.color >= 0 && icon.color < 8);
  assert.deepEqual(productIcon(product), icon);
  assert.equal(productIcon({ id: "UNKNOWN-USDT-PERP", symbol: "UNKNOWN.P" }).initials, "UN");
  for (const id of ["__proto__", "constructor", "../../btc", "https://example.com/icon.svg"]) {
    assert.equal(productIcon({ id, symbol: "<>" }).source, null);
    assert.equal(productIcon({ id, symbol: "<>" }).initials, "?");
  }
});

test("transparent white artwork has a contrasting background and fallback stays independent", () => {
  assert.equal(productIcon({ id: "ANET-USDT-PERP", symbol: "ANET.P" }).darkBackground, true);
  assert.equal(productIcon({ id: "MU-USDT-PERP", symbol: "MU.P" }).darkBackground, false);
  assert.equal(productIcon({ id: "UNKNOWN-USD", symbol: "UNKNOWN" }).darkBackground, false);
});

test("every bundled icon is a passive local image shipped by the static frontend build", () => {
  for (const file of new Set(Object.values(PRODUCT_ICON_FILES))) {
    assert.match(file, /^[a-z0-9-]+\.(svg|png|webp|jpg|ico)$/);
    const data = readFileSync(new URL(`../assets/product-icons/${file}`, import.meta.url));
    assert.ok(data.length > 0 && data.length < 1_000_000, `Unexpected image size: ${file}`);
    if (file.endsWith(".svg")) {
      const svg = data.toString("utf8");
      assert.match(svg, /<svg\b/);
      assert.doesNotMatch(svg, /<(?:script|foreignObject|image|title)\b|\bon\w+\s*=|(?:href|xlink:href)\s*=\s*["'](?!#)|url\(\s*["']?(?!#)[^\s"']/i);
    } else if (file.endsWith(".png")) {
      assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", file);
    } else if (file.endsWith(".jpg")) {
      assert.equal(data.subarray(0, 3).toString("hex"), "ffd8ff", file);
    } else if (file.endsWith(".ico")) {
      assert.equal(data.subarray(0, 4).toString("hex"), "00000100", file);
    } else {
      assert.equal(data.subarray(0, 4).toString("ascii"), "RIFF", file);
      assert.equal(data.subarray(8, 12).toString("ascii"), "WEBP", file);
    }
  }
  const build = readFileSync(new URL("../scripts/frontend.ts", import.meta.url), "utf8");
  assert.match(build, /readdir\(productIconDirectory/);
  assert.match(build, /staticFiles\.set\(`product-icons\//);
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.deepEqual(config.app.security.csp["img-src"], ["'self'", "data:"]);
});
