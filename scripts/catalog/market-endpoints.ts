export const COINBASE_API_ROOT = "https://api.exchange.coinbase.com/products";
export const KRAKEN_TICKER_ROOT = "https://api.kraken.com/0/public/Ticker";
export const BITSTAMP_API_ROOT = "https://www.bitstamp.net/api/v2";
export const BYBIT_API_ROOT = "https://api.bybit.com/v5/market";
export const GATE_API_ROOT = "https://api.gateio.ws/api/v4/futures/usdt";
export const OKX_API_ROOT = "https://www.okx.com/api/v5/market";
const BITGET_CFD_ROOT = "https://api.bitget.com/api/v3/cfd/market";

export const CURRENCIES_ENDPOINT = "https://api.exchange.coinbase.com/currencies";
export const BITSTAMP_MARKETS_ENDPOINT = BITSTAMP_API_ROOT + "/markets/";
export const BYBIT_STOCKS_ENDPOINT = BYBIT_API_ROOT + "/instruments-info"
  + "?category=linear&symbolType=stock&status=Trading&limit=1000";
export const GATE_CONTRACTS_ENDPOINT = GATE_API_ROOT + "/contracts";
export const OKX_INSTRUMENTS_ENDPOINT = "https://www.okx.com/api/v5/public/instruments";
export const BITGET_TICKERS_ENDPOINT = `${BITGET_CFD_ROOT}/tickers` as const;
export const BITGET_CFD_CANDLES = `${BITGET_CFD_ROOT}/history-candlestick` as const;
