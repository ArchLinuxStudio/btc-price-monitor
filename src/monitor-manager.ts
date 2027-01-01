import { createProductIcon } from "./product-icons.js";
import {
  marketSourceNames, productDisplaySymbol, productQuoteCurrency, productMarketDescription,
} from "./product-labels.js";
import { isForexSearch, searchProducts } from "./product-search.js";
import { DEFAULT_PRODUCTS, productKey, type Product } from "./product-model.js";
import type { WatchRow } from "./watchlist-sections.js";
import type { CatalogView } from "./monitor-catalog.js";
import { clearElement, listingLabel, createTextSpan, setProductSymbol, type MonitorElements } from "./monitor-elements.js";

interface ManagerState {
  selectedProducts: readonly Product[];
  watchRows: readonly WatchRow[];
  confirmingClear: boolean;
  hasSections: boolean;
}

interface ManagerActions {
  addProduct: (product: Product) => void;
  removeProduct: (key: string, index: number) => void;
  ensureCatalog: (force: boolean) => Promise<Product[]>;
}

function populateManagerRow(row: HTMLElement, product: Product): void {
  row.className = "manager-row";
  row.dataset.productKey = productKey(product);
  const details = createTextSpan("manager-details", "");
  const symbol = createTextSpan("manager-symbol", "");
  setProductSymbol(symbol, productDisplaySymbol(product));
  const description = product.name.split(" · ")[0] || product.symbol;
  const market = product.marketType === "cfd" || product.venue === "eastmoney"
    ? product.name : `${description} · ${productMarketDescription(product)}`;
  details.append(symbol, createTextSpan("manager-name", market));
  row.append(createProductIcon(product), details,
    createTextSpan("manager-venue", product.marketType === "cfd" ? "Bitget 买一"
      : product.venue ? marketSourceNames[product.venue] : "自动"));
}

export function renderManagerList(
  elements: Pick<MonitorElements, "managerList" | "search" | "clearWatchlist" | "clearPrompt" | "clearConfirmation">,
  state: ManagerState,
  catalog: CatalogView,
  actions: ManagerActions,
): Product[] {
  const { selectedProducts, watchRows, confirmingClear, hasSections } = state;
  const { catalogState, catalogListings, catalogPartial } = catalog;
  const { addProduct, removeProduct, ensureCatalog } = actions;

  function renderSelectedProduct(product: Product, index: number): void {
    const row = document.createElement("div");
    populateManagerRow(row, product);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "manager-remove";
    remove.setAttribute("aria-label", `删除 ${listingLabel(product)}`);
    remove.textContent = "×";
    remove.addEventListener("click", () => removeProduct(productKey(product), index));
    row.appendChild(remove);
    elements.managerList.appendChild(row);
  }

  function renderSearchProduct(product: Product): void {
    const selectedIndex = selectedProducts.findIndex((entry) => productKey(entry) === productKey(product));
    if (selectedIndex >= 0) {
      renderSelectedProduct(selectedProducts[selectedIndex], selectedIndex);
      return;
    }

    const row = document.createElement("button");
    row.type = "button";
    populateManagerRow(row, product);
    row.setAttribute("aria-label", `添加 ${listingLabel(product)}，${product.name}，${productQuoteCurrency(product)} ${productMarketDescription(product)}`);

    const action = createTextSpan("manager-action", "+");
    action.setAttribute("aria-hidden", "true");
    row.appendChild(action);
    row.addEventListener("click", () => addProduct(product));
    elements.managerList.appendChild(row);
  }

  function renderManagerMessage(message: string, retry: boolean): void {
    const row = document.createElement("p");
    row.className = "manager-message";
    row.appendChild(document.createTextNode(message));
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "manager-retry";
      button.setAttribute("aria-label", "重新加载交易所目录");
      button.textContent = "↻";
      button.addEventListener("click", () => void ensureCatalog(true));
      row.appendChild(button);
    }
    elements.managerList.appendChild(row);
  }

  clearElement(elements.managerList);
  const query = elements.search.value.trim();
  elements.clearWatchlist.hidden = confirmingClear || !!query || watchRows.length < 2;
  elements.clearConfirmation.hidden = !confirmingClear;
  elements.managerList.hidden = confirmingClear;

  if (confirmingClear) {
    elements.clearPrompt.textContent = hasSections ? "清空品种和板块？" : `移除全部 ${selectedProducts.length} 项自选？`;
    return [];
  }

  if (!query) {
    if (!selectedProducts.length) renderManagerMessage("暂无自选，搜索后即可添加", false);
    let index = 0;
    for (const row of watchRows) {
      if (typeof row === "string") {
        renderSelectedProduct(selectedProducts[index], index);
        index++;
      } else {
        elements.managerList.appendChild(createTextSpan("manager-section", row.name));
      }
    }
    return [];
  }

  const limit = isForexSearch(query) ? catalogListings.length : 24;
  const visibleSearchResults = searchProducts(catalogListings, query, limit);
  // Keep the original automatic USD rows available after removal, alongside venue listings.
  const removedDefaults = DEFAULT_PRODUCTS.filter(product => !selectedProducts.some(entry => productKey(entry) === product.id));
  visibleSearchResults.push(...searchProducts(removedDefaults, query, 24 - visibleSearchResults.length));
  visibleSearchResults.forEach(renderSearchProduct);
  if (catalogState === "idle" || catalogState === "loading") renderManagerMessage("正在加载交易所目录…", false);
  else if (catalogState === "error") renderManagerMessage("交易所目录加载失败", true);
  else if (catalogPartial) renderManagerMessage("部分交易所目录暂不可用", true);
  else if (visibleSearchResults.length === 0) renderManagerMessage("没有匹配的行情品种", false);

  return visibleSearchResults;
}
