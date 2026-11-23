import type { Product } from "./watchlist.js";
import { PRODUCT_ICON_FILES, PRODUCT_ICON_DARK_FILES } from "./product-icon-catalog.js";

export interface ProductIcon {
  source: string | null;
  initials: string;
  color: number;
  darkBackground: boolean;
}

export function productIcon(product: Pick<Product, "id" | "symbol">): ProductIcon {
  // Match canonical IDs, never a provider symbol or a remote catalog image URL.
  // These established assets share artwork across explicitly labeled markets.
  // Do not extrapolate ticker aliases for arbitrary tokens or TradFi products.
  const knownCrypto = /^(BTC|ETH|SOL|XRP)-USDT(?:-CRYPTO-PERP)?$/.exec(product.id);
  const iconId = knownCrypto ? `${knownCrypto[1]}-USD` : product.id;
  const file = Object.prototype.hasOwnProperty.call(PRODUCT_ICON_FILES, iconId)
    ? PRODUCT_ICON_FILES[iconId]
    : undefined;
  const ticker = product.symbol.replace(/\.P$/, "");
  const initials = ticker.replace(/[^A-Z0-9]/g, "").slice(0, 2) || "?";
  let hash = 0;
  for (let index = 0; index < product.id.length; index += 1) {
    hash = (hash * 31 + product.id.charCodeAt(index)) >>> 0;
  }
  return {
    source: file ? `./product-icons/${file}` : null,
    initials,
    color: hash % 8,
    darkBackground: file !== undefined && PRODUCT_ICON_DARK_FILES.includes(file),
  };
}

export function createProductIcon(product: Pick<Product, "id" | "symbol">): HTMLSpanElement {
  const icon = productIcon(product);
  const container = document.createElement("span");
  container.className = `asset-icon icon-color-${icon.color}`;
  if (icon.darkBackground) container.classList.add("icon-dark");
  container.setAttribute("aria-hidden", "true");
  const fallback = document.createElement("span");
  fallback.textContent = icon.initials;
  container.appendChild(fallback);

  if (icon.source) {
    const image = document.createElement("img");
    image.alt = "";
    image.width = 14;
    image.height = 14;
    image.draggable = false;
    image.hidden = true;
    image.addEventListener("load", () => {
      fallback.hidden = true;
      image.hidden = false;
      container.classList.add("has-image");
    }, { once: true });
    image.addEventListener("error", () => {
      image.remove();
      fallback.hidden = false;
      container.classList.remove("has-image");
    }, { once: true });
    image.src = icon.source;
    container.appendChild(image);
  }
  return container;
}
