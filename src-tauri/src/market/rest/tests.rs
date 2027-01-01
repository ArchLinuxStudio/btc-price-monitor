use super::*;
use opening::Window;
use serde_json::json;
use std::cell::Cell;

const MIDNIGHT: i64 = 1_735_689_600_000;
const NOW: i64 = MIDNIGHT + 43_200_000;

fn spot(base: &str) -> Product {
    serde_json::from_value(json!({
        "id": format!("{base}-USD"), "symbol": base,
        "bitstampSymbol":format!("{}usd", base.to_lowercase()),
        "krakenSymbol":format!("{base}/USD")
    }))
    .unwrap()
}

fn stock() -> Product {
    serde_json::from_value(json!({
        "id":"AMD-USDT-PERP", "symbol":"AMD.P", "bybitSymbol":"AMDSTOCKUSDT",
        "gateSymbol":"AMD_USDT", "okxSymbol":"AMD-USDT-SWAP",
        "marketType":"perpetual", "quoteCurrency":"USDT", "assetClass":"equity"
    }))
    .unwrap()
}

fn forex(currency: &str) -> Product {
    serde_json::from_value(json!({
        "id":format!("USD-{currency}-CFD"), "symbol":format!("USD/{currency}"),
        "bitgetSymbol":format!("USD{currency}"), "marketType":"cfd",
        "quoteCurrency":currency, "assetClass":"forex", "venue":"bitget"
    }))
    .unwrap()
}

#[test]
fn ticker_routes_require_an_exact_listing_and_only_bitget_can_batch() {
    for (source, product, url) in [
        (
            "coinbase",
            spot("BTC"),
            "https://api.exchange.coinbase.com/products/BTC-USD/ticker",
        ),
        (
            "bybit",
            stock(),
            "https://api.bybit.com/v5/market/tickers?category=linear&symbol=AMDSTOCKUSDT",
        ),
        (
            "gate",
            stock(),
            "https://api.gateio.ws/api/v4/futures/usdt/tickers?contract=AMD_USDT",
        ),
        (
            "okx",
            stock(),
            "https://www.okx.com/api/v5/market/ticker?instId=AMD-USDT-SWAP",
        ),
        (
            "bitget",
            forex("CNH"),
            "https://api.bitget.com/api/v3/cfd/market/tickers?symbol=USDCNH",
        ),
    ] {
        assert_eq!(ticker::url(source, &[product]).unwrap().as_str(), url);
    }
    assert_eq!(
        ticker::url("bitget", &[forex("CNH"), forex("JPY")])
            .unwrap()
            .as_str(),
        "https://api.bitget.com/api/v3/cfd/market/tickers"
    );
    assert!(ticker::url("coinbase", &[]).is_none());
    assert!(ticker::url("coinbase", &[spot("BTC"), spot("ETH")]).is_none());
    assert!(ticker::url("bitget", &[forex("CNH"), stock()]).is_none());
    assert!(ticker::url("okx", &[spot("BTC")]).is_none());
    assert!(ticker::url("bitfinex", &[spot("BTC")]).is_none());
    let mut product = stock();
    product.venue = Some("gate".into());
    assert!(ticker::url("bybit", &[product]).is_none());
}

#[test]
fn quiet_coinbase_rest_uses_last_trade_time_and_never_uses_24h_change() {
    let body = json!({"price":"118700.55","time":"2025-01-01T00:00:00.123456Z","change24h":19});
    let quote = ticker::parse("coinbase", &spot("BTC"), &body, NOW).unwrap();
    assert_eq!(
        serde_json::to_value(quote).unwrap(),
        json!({
            "asset":"BTC-USD","price":118700.55,"source":"coinbaseRest","marketSource":"coinbase",
            "transport":"rest","sourceLabel":"Coinbase REST","receivedAt":MIDNIGHT+123,
            "exchangeAt":MIDNIGHT+123
        })
    );
    let fallback = ticker::parse("coinbase", &spot("BTC"), &json!({"price":12}), NOW).unwrap();
    assert_eq!(fallback.received_at, NOW);
    for price in [
        json!(null),
        json!("NaN"),
        json!("inf"),
        json!(true),
        json!("0"),
        json!(-1),
    ] {
        assert!(ticker::parse("coinbase", &spot("BTC"), &json!({"price":price}), NOW).is_none());
    }
}

#[test]
fn perpetual_tickers_preserve_their_source_and_freshness_rules() {
    let mut bybit = json!({"retCode":0,"result":{"list":[{"symbol":"AMDSTOCKUSDT","lastPrice":"142.3"}]},"time":NOW-500});
    let mut gate = json!([{"contract":"AMD_USDT","last":142.4}]);
    let mut okx = json!({"code":"0","data":[{"instId":"AMD-USDT-SWAP","ts":(NOW-13000).to_string(),"last":"142.5"}]});
    for (source, payload, price, exchange_at, received_at, label) in [
        ("bybit", &bybit, 142.3, NOW - 500, NOW, "Bybit REST"),
        ("gate", &gate, 142.4, NOW, NOW, "Gate REST"),
        ("okx", &okx, 142.5, NOW - 13000, NOW - 13000, "OKX REST"),
    ] {
        let q = ticker::parse(source, &stock(), payload, NOW).unwrap();
        assert_eq!(q.market_source, source);
        assert_eq!(q.source, format!("{source}Rest"));
        assert_eq!(q.source_label, label);
        assert_eq!(
            (q.price, q.exchange_at, q.received_at),
            (price, exchange_at, received_at)
        );
    }
    bybit["result"]["list"][0]["symbol"] = json!("AMDUSDT");
    gate[0]["contract"] = json!("BTC_USDT");
    okx["data"][0]["instId"] = json!("AMD-USDT");
    for (source, body) in [("bybit", bybit), ("gate", gate), ("okx", okx)] {
        assert!(ticker::parse(source, &stock(), &body, NOW).is_none());
        assert!(ticker::parse(source, &stock(), &Value::Null, NOW).is_none());
    }
}

#[test]
fn bitget_only_uses_the_latest_valid_bid_per_selected_instrument() {
    let body = json!({"code":"00000","data":[
        {"symbol":"USDCNH.s","bid1":"7.2","quoteTime":NOW.to_string()},
        {"symbol":"USDCNH","bid1":"7.1","quoteTime":(NOW-2000).to_string()},
        {"symbol":"USDCNH","bid1":"7.0","quoteTime":(NOW-1000).to_string(),"ask1":"7.9"},
        {"symbol":"USDCNH","bid1":"8","quoteTime":(NOW-1500).to_string()},
        {"symbol":"USDCNH","bid1":"9","quoteTime":(NOW+60001).to_string()},
        {"symbol":"USDJPY","bid1":"154.3","quoteTime":(NOW+200).to_string()},
        {"symbol":"USDCHF","bid1":"1.2","quoteTime":NOW.to_string()}
    ]});
    let quotes = ticker::bids(&[forex("CNH"), forex("JPY")], &body, NOW);
    assert_eq!(quotes.len(), 2);
    assert_eq!(quotes[0].asset, "USD-CNH-CFD");
    assert_eq!((quotes[0].price, quotes[0].received_at), (7.0, NOW - 1000));
    assert_eq!(quotes[1].asset, "USD-JPY-CFD");
    assert_eq!((quotes[1].price, quotes[1].received_at), (154.3, NOW));
    for invalid in [
        json!("1e3"),
        json!("1."),
        json!(".1"),
        json!("1.2.3"),
        json!("0"),
        json!(1),
    ] {
        assert!(bitget_bid(&json!({"bid1":invalid,"quoteTime":NOW.to_string()})).is_none());
    }
    for time in [
        json!(NOW),
        json!("123456789012"),
        json!("123456789012Z"),
        json!("0000000000000"),
    ] {
        assert!(bitget_bid(&json!({"bid1":"7.1","quoteTime":time})).is_none());
    }
}

#[test]
fn bitget_batch_only_confirms_pairs_with_valid_bids() {
    use crate::market::{model::Subscriptions, selection::Book};

    let pairs = [forex("CNH"), forex("JPY")];
    let mut book = Book::new(Subscriptions::new(pairs.to_vec()), false, NOW);
    let cnh = json!({"symbol":"USDCNH","bid1":"6.68203","quoteTime":NOW.to_string()});
    let jpy = json!({"symbol":"USDJPY","bid1":"162.592","quoteTime":NOW.to_string()});
    let mut poll = |elapsed, payload: Value| {
        let now = NOW + elapsed;
        for bid in ticker::bids(&pairs, &payload, now) {
            book.accept(bid, now);
        }
        book.snapshot(now)
    };
    poll(0, json!({"code":"00000","data":[cnh,jpy]}));
    poll(5_000, json!({"code":"00000","data":[jpy]}));
    let invalid = json!({"symbol":"USDCNH","bid1":"0","quoteTime":NOW.to_string()});
    poll(10_000, json!({"code":"00000","data":[invalid,jpy]}));
    let partial = poll(15_000, json!({"code":"00000","data":[jpy]}));
    assert_eq!(partial.status, "partial");
    assert!(partial.prices["bitget:USD-CNH-CFD"].as_ref().unwrap().stale);
    assert!(!partial.prices["bitget:USD-JPY-CFD"].as_ref().unwrap().stale);

    // Neither a failed response nor a rate-limit payload renews the surviving pair.
    poll(20_000, Value::Null);
    poll(25_000, json!({"code":"25004","data":[cnh,jpy]}));
    assert_eq!(book.snapshot(NOW + 27_001).status, "reconnecting");
}

#[test]
fn retry_delays_distinguish_access_denial_rate_limiting_and_other_errors() {
    assert_eq!(cooldown("gate", 403, &Value::Null), 600_000);
    assert_eq!(cooldown("coinbase", 429, &Value::Null), 60_000);
    assert_eq!(cooldown("bybit", 401, &Value::Null), 0);
    assert_eq!(cooldown("bitget", 401, &Value::Null), 600_000);
    for (source, code, delay) in [
        ("okx", "50011", 60_000),
        ("okx", "50040", 60_000),
        ("okx", "25004", 0),
        ("bitget", "25004", 60_000),
        ("bitget", "429", 60_000),
        ("bitget", "40006", 600_000),
        ("bitget", "00000", 0),
        ("gate", "50040", 0),
    ] {
        assert_eq!(cooldown(source, 200, &json!({"code":code})), delay);
    }
}

#[test]
fn utc_urls_select_the_correct_bar_units_and_bid_side() {
    let window = Window::new(MIDNIGHT, NOW);
    for (source, wire, path, query) in [
        ("coinbase","BTC-USD","/products/BTC-USD/candles","granularity=3600&start=2025-01-01T00%3A00%3A00.000Z&end=2025-01-01T12%3A00%3A00.000Z"),
        ("bitstamp","btcusd","/api/v2/ohlc/btcusd/","step=3600&limit=24&start=1735689600&end=1735732800"),
        ("bybit","AMDSTOCKUSDT","/v5/market/kline","category=linear&symbol=AMDSTOCKUSDT&interval=D&start=1735689600000&end=1735732800000&limit=2"),
        ("gate","AMD_USDT","/api/v4/futures/usdt/candlesticks","contract=AMD_USDT&interval=1d&from=1735689600&to=1735732800"),
        ("okx","AMD-USDT-SWAP","/api/v5/market/candles","instId=AMD-USDT-SWAP&bar=1Dutc&limit=2"),
        ("bitget","USDCNH","/api/v3/cfd/market/history-candlestick","symbol=USDCNH&interval=1d&side=buy&limit=2"),
    ] {
        let url = window.url(source,wire).unwrap();
        assert_eq!(url.path(),path);
        assert_eq!(url.query(),Some(query));
    }
    assert!(window.url("bitfinex", "tBTCUSD").is_none());
}

#[test]
fn kraken_combines_pairs_and_only_matches_explicit_modern_mappings() {
    let products = [spot("BTC"), spot("ETH")];
    assert_eq!(
        opening::kraken_url(&products).unwrap().as_str(),
        "https://api.kraken.com/0/public/Ticker?pair=BTC%2FUSD%2CETH%2FUSD&assetVersion=1"
    );
    let mut body = json!({"error":[],"result":{
        "btc/usd":{"o":"123"},"ETH/USD":{"o":"11.5"},"XETHZUSD":{"o":"90"},"BTC/USDT":{"o":22}
    }});
    assert_eq!(
        opening::kraken_opens(&products, &body),
        HashMap::from([("BTC-USD".to_owned(), 123.0), ("ETH-USD".to_owned(), 11.5)])
    );
    body["error"] = json!(["rate limited"]);
    assert!(opening::kraken_opens(&products, &body).is_empty());
}

#[test]
fn sparse_hourly_candles_use_first_traded_open_within_the_requested_window() {
    let sec = MIDNIGHT / 1000;
    let window = Window::new(MIDNIGHT, NOW);
    let coinbase = json!([
        [sec - 1, 0, 0, 17],
        [sec + 36000, 0, 0, 15],
        [sec + 1, 0, 0, 0],
        [sec + 21600, 0, 0, "12.5"]
    ]);
    let bitstamp = json!({"data":{"ohlc":[
        {"timestamp":sec-1,"open":"10","volume":"2"},
        {"timestamp":sec+7200,"open":"11","volume":"5"},
        {"timestamp":sec,"open":"12","volume":"0"},
        {"timestamp":sec+3600,"open":"13","volume":"2"}
    ]}});
    assert_eq!(window.parse("coinbase", "BTC-USD", &coinbase), Some(12.5));
    assert_eq!(window.parse("bitstamp", "btcusd", &bitstamp), Some(13.0));
    let early = Window::new(MIDNIGHT, MIDNIGHT);
    assert_eq!(early.parse("coinbase", "BTC-USD", &coinbase), None);
    assert_eq!(early.parse("bitstamp", "btcusd", &bitstamp), None);
}

#[test]
fn daily_opens_require_exact_utc_midnight_and_valid_payloads() {
    let window = Window::new(MIDNIGHT, NOW);
    let yesterday = MIDNIGHT - 86_400_000;
    let bybit = json!({"retCode":0,"result":{"symbol":"AMDSTOCKUSDT","list":[[yesterday,"11"],[MIDNIGHT.to_string(),"12"]]}});
    let gate = json!([{"t":yesterday/1000,"o":"8"},{"t":MIDNIGHT/1000,"o":"13"}]);
    let okx = json!({"code":"0","data":[
        [MIDNIGHT,"11",0,0,0,0,0,0,"X"],[MIDNIGHT.to_string(),"14",0,0,0,0,0,0,"0"]
    ]});
    let bitget = json!({"code":"00000","data":[[MIDNIGHT.to_string(),"15","17","14","16"]]});
    for (source, wire, body, open) in [
        ("bybit", "AMDSTOCKUSDT", &bybit, 12.0),
        ("gate", "AMD_USDT", &gate, 13.0),
        ("okx", "AMD-USDT-SWAP", &okx, 14.0),
        ("bitget", "USDCNH", &bitget, 15.0),
    ] {
        assert_eq!(window.parse(source, wire, body), Some(open));
        assert_eq!(
            Window::new(MIDNIGHT + 86_400_000, NOW).parse(source, wire, body),
            None
        );
        assert_eq!(window.parse(source, wire, &Value::Null), None);
    }
    assert_eq!(window.parse("bybit", "AMDUSDT", &bybit), None);
    let invalid = json!({"code":"00000","data":[[MIDNIGHT.to_string(),"15","13","14","16"]]});
    assert_eq!(window.parse("bitget", "USDCNH", &invalid), None);
}

#[tokio::test]
async fn failed_opens_do_not_discard_peers_or_exceed_three_in_flight() {
    let running = Cell::new(0);
    let peak = Cell::new(0);
    let work = ["a", "b", "c", "d", "e", "f", "g"].into_iter().map(|id| {
        let (running, peak) = (&running, &peak);
        async move {
            running.set(running.get() + 1);
            peak.set(peak.get().max(running.get()));
            tokio::task::yield_now().await;
            running.set(running.get() - 1);
            match id {
                "b" => (id, None, 600_000),
                "f" => (id, None, 60_000),
                _ => (id, Some(2.0), 0),
            }
        }
    });
    let (prices, delay) = collect_opens("bitget", work, Duration::from_secs(8)).await;
    assert_eq!(peak.get(), 3);
    assert_eq!(delay, 600_000);
    assert_eq!(prices.len(), 5);
    assert_eq!(prices.get("b"), None);
    assert_eq!(prices["g"], 2.0);
}

#[tokio::test(start_paused = true)]
async fn a_stalled_open_cannot_erase_completed_prices_or_cooldowns() {
    let deadline = Duration::from_secs(8);
    let start = tokio::time::Instant::now();
    let work = ["slow", "done", "throttled"]
        .into_iter()
        .map(|id| async move {
            match id {
                "slow" => std::future::pending().await,
                "throttled" => (id, None, 60_000),
                _ => (id, Some(7.215), 0),
            }
        });
    let (prices, delay) = collect_opens("bitget", work, deadline).await;
    assert_eq!(start.elapsed(), deadline);
    assert_eq!(prices, HashMap::from([("done".to_owned(), 7.215)]));
    assert_eq!(delay, 60_000);
}

#[tokio::test]
async fn json_size_limit_is_inclusive_and_malformed_bodies_fail_closed() {
    for (body, limit, expected) in [
        ("[1]", 3, Some(json!([1]))),
        ("[1]", 2, None),
        ("[x]", 3, None),
    ] {
        let response = tauri::http::Response::new(body);
        assert_eq!(read_json(response.into(), limit).await.unwrap(), expected);
    }
}
