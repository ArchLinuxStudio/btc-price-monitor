use super::*;
use serde_json::json;

fn snapshot(directory: Directory) -> Value {
    serde_json::to_value(directory.finish().unwrap()).unwrap()
}

fn spot() -> Value {
    json!({
        "instType":"SPOT","state":"live","ruleType":"normal","instId":"BTC-USDT",
        "instCategory":"1","baseCcy":"BTC","quoteCcy":"USDT"
    })
}

fn swap(base: &str, category: &str) -> Value {
    json!({
        "instType":"SWAP","state":"live","ruleType":"normal","instId": format!("{base}-USDT-SWAP"),
        "instCategory":category,"ctType":"linear","settleCcy":"USDT",
        "instFamily":format!("{base}-USDT"),"uly":format!("{base}-USDT")
    })
}

fn bybit() -> Value {
    json!({
        "underlyingTicker":"AMD", "symbol":"AMDSTOCKUSDT", "symbolType":"stock",
        "marketRegion":"US", "contractType":"LinearPerpetual", "status":"Trading",
        "quoteCoin":"USDT", "settleCoin":"USDT", "fullName":"Advanced  Micro\nDevices "
    })
}

#[test]
fn commands_are_monitor_only() {
    assert!(check_scope(crate::MAIN_WINDOW_LABEL).is_ok());
    assert!(check_scope(crate::CHART_WINDOW_LABEL).is_err());
    assert!(check_scope("untrusted").is_err());
}

#[test]
fn coinbase_requires_exact_usd_and_online_trading_and_sanitizes_names() {
    let mut directory = Directory::default();
    let btc =
        json!({"id":"BTC-USD","status":"online","base_currency":"BTC","quote_currency":"USD"});
    let mut rows = vec![
        btc.clone(),
        btc,
        json!({"id":"A-USD","status":"online","base_currency":"A","quote_currency":"USD"}),
        json!({"id":"X-USD","status":"online","base_currency":"X","quote_currency":"USD"}),
        json!({"id":"BTC-USDT","status":"online","base_currency":"BTC","quote_currency":"USDT"}),
        json!({"id":"ETH-USD","status":"online","base_currency":"X","quote_currency":"USD"}),
        json!({"id":"BTC/ETH-USD","status":"online","base_currency":"BTC/ETH","quote_currency":"USD"}),
        json!({"id":"ETH-USD","status":"offline","base_currency":"ETH","quote_currency":"USD"}),
    ];
    for key in ["trading_disabled", "cancel_only", "post_only"] {
        let mut row =
            json!({"id":"ETH-USD","status":"online","base_currency":"ETH","quote_currency":"USD"});
        row[key] = json!(true);
        rows.push(row);
    }
    directory.coinbase(
        &Value::Array(rows),
        &json!([
            {"id":"BTC","name":"  Bitcoin\u{0000}\n Main  "},
            {"id":"A","name":"a".repeat(200)}
        ]),
    );
    let result = snapshot(directory);
    assert_eq!(
        result["products"],
        json!([
            {"id":"A-USD","name":"a".repeat(100)},
            {"id":"BTC-USD","name":"Bitcoin Main"},
            {"id":"X-USD","name":"X"}
        ])
    );
    assert_eq!(result["availability"]["coinbase"], true);
}

#[test]
fn exact_equity_aliases_merge_without_overwriting_the_preferred_name() {
    let mut directory = Directory::default();
    directory.bybit(&json!({"retCode":0,"result":{"list":[bybit(),bybit()]}}));
    directory.gate(&json!([
        {"name":"AMD_USDT","contract_type":"stocks","status":"trading"},
        {"name":"MU_USDT","contract_type":"stocks","status":"trading"},
        {"name":"BRK.B_USDT","contract_type":"stocks","status":"trading"},
        {"name":"BTC_USDT","contract_type":"crypto","status":"trading"},
        {"name":"XYZ_USDT","contract_type":"stocks","status":"trading","in_delisting":true},
        {"name":"ABC_USDT","contract_type":"stocks","status":"offline"}
    ]));
    directory.okx_swap(&json!({"code":"0","data":[swap("AMD","3"), swap("AMD","1")]}));
    let result = snapshot(directory);
    assert_eq!(
        result["products"],
        json!([
            {"id":"AMD-USDT-CRYPTO-PERP","name":"AMD · OKX 加密货币 USDT永续","okxSymbol":"AMD-USDT-SWAP"},
            {"id":"AMD-USDT-PERP","name":"Advanced Micro Devices · USDT永续",
                "bybitSymbol":"AMDSTOCKUSDT","gateSymbol":"AMD_USDT","okxSymbol":"AMD-USDT-SWAP"},
            {"id":"MU-USDT-PERP","name":"MU · Gate USDT永续","gateSymbol":"MU_USDT"}
        ])
    );
}

#[test]
fn bybit_rejects_wrong_asset_and_contract_metadata() {
    for (field, value) in [
        ("symbolType", "crypto"),
        ("contractType", "InversePerpetual"),
        ("marketRegion", "CN"),
        ("settleCoin", "USD"),
        ("quoteCoin", "USDC"),
        ("status", "offline"),
        ("symbol", "A_USDT"),
        ("underlyingTicker", "AMD/STOCK"),
    ] {
        let mut directory = Directory::default();
        let mut row = bybit();
        row[field] = json!(value);
        directory.bybit(&json!({"retCode":0,"result":{"list":[row]}}));
        assert!(directory.finish().is_err(), "{field}");
    }
}

#[test]
fn okx_categories_stay_distinct_and_require_matching_family_settlement_and_rule() {
    let mut directory = Directory::default();
    let mut bad_spot = spot();
    bad_spot["instCategory"] = json!("3");
    bad_spot["instId"] = json!("AMD-USDT");
    bad_spot["baseCcy"] = json!("AMD");
    let mut other_book = spot();
    other_book["instId"] = json!("BTC-USD");
    directory.okx_spot(&json!({"code":"0","data":[spot(), bad_spot,other_book]}));
    let mut swaps = vec![
        swap("BTC", "1"),
        swap("AMD", "3"),
        swap("XAU", "4"),
        swap("EURUSD", "5"),
        swap("US10Y", "6"),
        swap("UNKNOWN", "7"),
    ];
    for (key, value) in [
        ("instType", "FUTURES"),
        ("state", "preopen"),
        ("ruleType", "pre_market"),
        ("instFamily", "ETH-USDT"),
        ("uly", "ETH-USDT"),
        ("ctType", "inverse"),
        ("settleCcy", "USD"),
    ] {
        let mut row = swap("TEST", "1");
        row[key] = json!(value);
        swaps.push(row);
    }
    directory.okx_swap(&json!({"code":"0","data":swaps}));
    let result = directory.finish().unwrap();
    assert_eq!(
        result
            .products
            .iter()
            .map(|p| p.id.as_str())
            .collect::<Vec<_>>(),
        [
            "AMD-USDT-PERP",
            "BTC-USDT",
            "BTC-USDT-CRYPTO-PERP",
            "EURUSD-USDT-FOREX-PERP",
            "US10Y-USDT-BOND-PERP",
            "XAU-USDT-COMMODITY-PERP"
        ]
    );
}

#[test]
fn partial_catalog_retains_valid_forex_rows_and_marks_incomplete_bids_unavailable() {
    let mut directory = Directory::default();
    directory.bybit(&json!({"retCode":10001,"result":{"list":[bybit()]}}));
    directory.gate(&json!([]));
    directory.okx_spot(&json!({"code":"0","data":[]}));
    directory.okx_swap(&json!({"code":"50011","data":[swap("AMD","3")]}));
    directory.bitget(&json!({"code":"00000","data":[
        {"symbol":"USDCNH","bid1":"7.1","quoteTime":"1787961600000"},
        {"symbol":"USDCNH.s","bid1":"7.1","quoteTime":"1787961600000"},
        {"symbol":"XAUUSD","bid1":"2400","quoteTime":"1787961600000"},
        {"symbol":"USDUSD","bid1":"1","quoteTime":"1787961600000"},
        {"symbol":"EURUSD","bid1":1.05,"quoteTime":"1787961600000"},
        {"symbol":"GBPUSD","bid1":"1.23","quoteTime":"invalid"}
    ]}));
    let result = snapshot(directory);
    assert_eq!(
        result,
        json!({
            "products":[{"id":"USD-CNH-CFD","bitgetSymbol":"USDCNH"}],
            "availability":{"coinbase":false,"bybit":false,"gate":true,"okxSpot":true,"okxSwap":false,"bitget":false}
        })
    );
    let mut directory = Directory::default();
    directory.bitget(&json!({"code":"00000","data":[
        {"symbol":"EURUSD","bid1":"1.05","quoteTime":"1787961600000"},
        {"symbol":"XAUUSD"}
    ]}));
    assert!(directory.finish().unwrap().availability.bitget);
}

#[test]
fn backup_directory_requires_enabled_spot_pairs_with_an_exact_usd_symbol() {
    let pairs = directory::bitstamp(&json!([
        {"base_currency":"SOL","counter_currency":"USD","market_type":"SPOT","trading":"Enabled","market_symbol":"SOLUSD"},
        {"base_currency":"BTC","counter_currency":"USDT","market_type":"SPOT","trading":"Enabled","market_symbol":"btcusdt"},
        {"base_currency":"DOGE","counter_currency":"USD","market_type":"SPOT","trading":"Enabled","market_symbol":"otherusd"},
        {"base_currency":"ETH","counter_currency":"USD","market_type":"SPOT","trading":"Disabled","market_symbol":"ethusd"},
        {"base_currency":"BTC","counter_currency":"USD","market_type":"PERP","trading":"Enabled","market_symbol":"btcusd"}
    ])).unwrap();
    assert_eq!(pairs, HashMap::from([("SOL".into(), "solusd".into())]));
    assert!(directory::bitstamp(&Value::Null).is_err());
    assert!(directory::bitstamp(&json!([])).is_err());
    assert!(Directory::default().finish().is_err());
}
