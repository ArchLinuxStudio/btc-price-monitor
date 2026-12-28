use super::request::Window;
use super::*;
use serde_json::json;

const MONDAY: i64 = 4 * DAY + 2_900 * WEEK;
const HOUR: i64 = 3_600_000;

fn series(source: &str, interval: &str) -> String {
    let (symbol, id) = match source {
        "coinbase" => ("BTC-USD", "BTC-USD"),
        "bybit" => ("BRKBSTOCKUSDT", "BRK.B-USDT-PERP"),
        "gate" => ("MU_USDT", "MU-USDT-PERP"),
        "okx" => ("BTC-USDT-SWAP", "BTC-USDT-CRYPTO-PERP"),
        "bitget" => ("EURUSD", "EUR-USD-CFD"),
        _ => panic!("unknown test source"),
    };
    json!([source, symbol, id, interval]).to_string()
}

#[test]
fn scoped_history_only_accepts_supported_series_and_request_fields() {
    assert!(authorize("chart").is_ok());
    for label in ["main", "settings", "about", "Chart"] {
        assert!(authorize(label).is_err());
    }
    for key in [
        r#"["coinbase","X-USD/../BTC-USD","BTC-USD","1d"]"#,
        r#"["coinbase","BTC-USDT","BTC-USDT","1h"]"#,
        r#"["okx","BTC-USDT","BTC-USDT-CRYPTO-PERP","1d"]"#,
        r#"["bybit","MUUSDT&start=0","MU-USDT-PERP","1m"]"#,
        r#"["gate","MU_USDT","AAPL-USDT-PERP","1m"]"#,
        r#"["bitget","EURUSD","EUR-USD-CFD","5m"]"#,
        r#"["kraken","BTC/USD","BTC-USD","1h"]"#,
    ] {
        assert!(Target::parse(key).is_err(), "{key}");
    }
    let mut input = json!({"kind":"history", "series":series("okx","1d"), "id":5});
    assert!(serde_json::from_value::<HistoryRequest>(input.clone()).is_ok());
    input["url"] = json!("https://example.invalid");
    assert!(serde_json::from_value::<HistoryRequest>(input).is_err());
}

#[test]
fn all_47_source_intervals_use_exact_tokens_and_exclusive_page_bounds() {
    let mut checked = 0;
    for (source, key, mapping) in [
        ("coinbase", "granularity", "1m:60 5m:300 15m:900 30m:900 1h:3600 4h:3600 6h:21600 1d:86400 1w:86400"),
        ("bybit", "interval", "1m:1 3m:3 5m:5 15m:15 30m:30 1h:60 2h:120 4h:240 6h:360 12h:720 1d:D 1w:W"),
        ("gate", "interval", "1m:1m 5m:5m 15m:15m 30m:30m 1h:1h 4h:4h 8h:8h 1d:1d 1w:1w"),
        ("okx", "bar", "1m:1m 3m:3m 5m:5m 15m:15m 30m:30m 1h:1H 2h:2H 4h:4H 6h:6Hutc 12h:12Hutc 1d:1Dutc 1w:1Wutc"),
        ("bitget", "interval", "1m:1m 15m:15m 1h:1h 4h:4h 1d:1d"),
    ] {
        for pair in mapping.split_whitespace() {
            let (interval, expected) = pair.split_once(':').unwrap();
            let series = series(source, interval);
            let target = Target::parse(&series).unwrap();
            for (before, recent) in [(None, false), (Some(MONDAY), false), (None, true)] {
                let w = Window::new(&target, before, MONDAY + 1_111, recent).unwrap();
                assert_eq!(w.end, if before.is_some() { MONDAY - 1 } else { MONDAY + 1_111 });
                assert_eq!(target.bucket(w.start), w.start);
                let url = w.url(&target).unwrap();
                let args: HashMap<_, _> = url.query_pairs().collect();
                assert_eq!(url.scheme(), "https");
                assert_eq!(args[key], expected);
                match source {
                    "coinbase" => {
                        assert_eq!(url.path(), "/products/BTC-USD/candles");
                        for (field, time) in [("start", w.start), ("end", w.end)] {
                            let iso = chrono::DateTime::parse_from_rfc3339(&args[field]).unwrap();
                            assert_eq!(iso.timestamp_millis(), time);
                        }
                    }
                    "bybit" => {
                        assert_eq!(args["category"], "linear");
                        assert_eq!(args["symbol"], "BRKBSTOCKUSDT");
                        assert_eq!(args["end"], w.end.to_string());
                        assert!(!args.contains_key("start"));
                    }
                    "gate" => {
                        assert_eq!(args["contract"], "MU_USDT");
                        assert_eq!(args["from"], (w.start / 1_000).to_string());
                        assert_eq!(args["to"], (w.end / 1_000).to_string());
                    }
                    "okx" => {
                        assert_eq!(args["instId"], "BTC-USDT-SWAP");
                        assert_eq!(args["after"], (w.end + 1).to_string());
                        assert_eq!(url.path().ends_with("/candles"), recent);
                    }
                    "bitget" => {
                        assert_eq!(args["symbol"], "EURUSD");
                        assert_eq!(args["side"], "buy");
                        assert_eq!(args["endTime"], (w.end + 1).to_string());
                        assert_eq!(args["limit"], if interval == "1d" { "90" } else { "100" });
                    }
                    _ => unreachable!(),
                }
            }
            checked += 1;
        }
    }
    assert_eq!(checked, 47);
}

fn response(source: &str, times: impl Iterator<Item = i64>) -> Value {
    let rows = times
        .map(|time| match source {
            "coinbase" => json!([time / 1_000, 95, 110, 100, 105, 0]),
            "gate" => json!({"t":time/1_000, "o":"100", "h":"110", "l":"95", "c":"105", "v":0}),
            "bybit" => json!([time.to_string(), "100", "110", "95", "105", "0"]),
            "okx" => json!([
                time.to_string(),
                "100",
                "110",
                "95",
                "105",
                "23",
                "0",
                "51",
                "1"
            ]),
            "bitget" => json!([time.to_string(), "100", "110", "95", "105"]),
            _ => unreachable!(),
        })
        .collect::<Vec<_>>();
    match source {
        "bybit" => json!({"retCode":0, "result":{"symbol":"BRKBSTOCKUSDT","list":rows}}),
        "okx" => json!({"code":"0","data":rows}),
        "bitget" => json!({"code":"00000","data":rows}),
        _ => Value::Array(rows),
    }
}

#[test]
fn okx_reference_requires_an_exact_tradfi_swap_and_a_historical_cursor() {
    let key = r#"["okx","NVDA-USDT-SWAP","NVDA-USDT-PERP","1d"]"#;
    let cursor = 1_767_225_600_000;
    let request: HistoryRequest = serde_json::from_value(json!({
        "id": 42, "series": key, "before": cursor, "kind": "reference"
    }))
    .unwrap();
    assert!(matches!(request.kind, Kind::Reference));
    let target = Target::parse(&request.series).unwrap();
    let window = Window::reference(&target, request.before, cursor).unwrap();
    assert_eq!(
        window.url(&target).unwrap().as_str(),
        "https://www.okx.com/priapi/v5/market/tradfi-combined-history-candles?instId=NVDA-USDT-SWAP&after=1767225600000&bar=1Dutc&limit=300&adjust=forward"
    );
    for invalid in [None, Some(-1), Some(0), Some(cursor + 1)] {
        assert_eq!(
            Window::reference(&target, invalid, cursor)
                .unwrap_err()
                .code,
            "invalid-time"
        );
    }
    assert!(Target::parse(r#"["okx","NVDA-USDT-SWAP","AMD-USDT-PERP","1d"]"#).is_err());
    for key in [
        r#"["okx","BTC-USDT-SWAP","BTC-USDT-CRYPTO-PERP","1d"]"#,
        r#"["okx","BTC-USDT","BTC-USDT","1d"]"#,
        r#"["gate","NVDA_USDT","NVDA-USDT-PERP","1d"]"#,
        r#"["bybit","NVDAUSDT","NVDA-USDT-PERP","1d"]"#,
    ] {
        let target = Target::parse(key).unwrap();
        assert_eq!(
            Window::reference(&target, Some(cursor), cursor)
                .unwrap_err()
                .code,
            "invalid-product"
        );
    }
    for key in [
        r#"["okx","XAU-USDT-SWAP","XAU-USDT-COMMODITY-PERP","1d"]"#,
        r#"["okx","EURUSD-USDT-SWAP","EURUSD-USDT-FOREX-PERP","1d"]"#,
        r#"["okx","US10Y-USDT-SWAP","US10Y-USDT-BOND-PERP","1d"]"#,
    ] {
        let target = Target::parse(key).unwrap();
        assert!(Window::reference(&target, Some(cursor), cursor).is_ok());
    }
}

#[test]
fn okx_reference_preserves_session_opens_and_omits_contract_volume() {
    for (interval, bar, latest) in [
        ("4h", "4H", MONDAY - 3 * HOUR),
        ("1d", "1Dutc", MONDAY - DAY),
        ("1w", "1Wutc", MONDAY - WEEK),
    ] {
        let key = json!(["okx", "NVDA-USDT-SWAP", "NVDA-USDT-PERP", interval]).to_string();
        let target = Target::parse(&key).unwrap();
        let window = Window::reference(&target, Some(MONDAY), MONDAY).unwrap();
        let url = window.url(&target).unwrap();
        assert!(url.query_pairs().any(|(k, v)| k == "bar" && v == bar));
        let old = latest - 2 * WEEK;
        let row = |time: i64| {
            json!([
                time.to_string(),
                "175.01",
                "183.46",
                "174.64",
                "182.48",
                "",
                "",
                "",
                "1"
            ])
        };
        let raw = json!({"code":"0","data":[row(MONDAY), row(latest), row(old), row(old)]});
        let page = payload::page(&target, &window, &raw).unwrap();
        assert_eq!(page.next_before, old);
        assert_eq!(page.history_complete, None);
        assert_eq!(page.candles.len(), 2);
        assert_eq!(page.candles[1].open_time, latest);
        assert_eq!(page.candles[0].close, 182.48);
        assert!(page.candles.iter().all(|c| c.volume.is_none()));
        assert!(serde_json::to_value(page).unwrap()["candles"][0]
            .get("volume")
            .is_none());

        let next = Window::reference(&target, Some(old), MONDAY).unwrap();
        let empty = payload::page(&target, &next, &json!({"code":"0","data":[]})).unwrap();
        assert_eq!(empty.next_before, 0);
        assert_eq!(empty.history_complete, Some(true));
        let error = payload::page(&target, &next, &json!({"code":"50011"})).unwrap_err();
        assert_eq!(error.status, Some(429));
    }
}

#[test]
fn okx_trade_and_reference_schemas_never_mix() {
    let target = Target::parse(r#"["okx","NVDA-USDT-SWAP","NVDA-USDT-PERP","1d"]"#).unwrap();
    let history = Window::new(&target, Some(MONDAY), MONDAY, false).unwrap();
    let reference = Window::reference(&target, Some(MONDAY), MONDAY).unwrap();
    let row = json!([
        (MONDAY - DAY).to_string(),
        "100",
        "110",
        "95",
        "105",
        "",
        "",
        "",
        "1"
    ]);
    let valid = json!({"code":"0","data":[row]});
    assert!(payload::page(&target, &history, &valid).is_err());
    let mut mixed = response("okx", std::iter::once(MONDAY - 2 * DAY));
    mixed["data"].as_array_mut().unwrap().push(row);
    assert!(payload::page(&target, &reference, &mixed).is_err());
    assert!(payload::page(&target, &history, &mixed).is_err());
    for (index, bad) in [
        (0, json!("-1")),
        (1, json!("0")),
        (2, json!("90")),
        (3, json!("NaN")),
        (4, json!(105)),
        (5, json!("0")),
        (6, json!(null)),
        (7, json!("1")),
        (8, json!("0")),
    ] {
        let mut raw = valid.clone();
        raw["data"][0][index] = bad;
        assert_eq!(
            payload::page(&target, &reference, &raw).unwrap_err().code,
            "malformed-response"
        );
    }
}

#[test]
fn complete_older_pages_keep_native_ohlcv_and_distinguish_missing_volume_from_zero() {
    for (source, size) in [
        ("coinbase", 300),
        ("bybit", 1_000),
        ("gate", 1_000),
        ("okx", 300),
        ("bitget", 100),
    ] {
        let series = series(source, "1h");
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, Some(MONDAY), MONDAY, false).unwrap();
        let raw = response(source, (1..=size).map(|i| MONDAY - i * HOUR));
        let page = payload::page(&target, &window, &raw).unwrap();
        assert_eq!(page.capacity, Some(size as usize));
        assert_eq!(page.candles.len(), size as usize);
        assert_eq!(page.next_before, MONDAY - size * HOUR);
        assert_eq!(page.history_complete, None);
        for (index, candle) in page.candles.iter().enumerate() {
            assert_eq!(candle.open_time, page.next_before + index as i64 * HOUR);
            assert_eq!(
                (candle.open, candle.high, candle.low, candle.close),
                (100.0, 110.0, 95.0, 105.0)
            );
            assert_eq!(candle.volume, (source != "bitget").then_some(0.0));
        }
        let json = serde_json::to_value(page).unwrap();
        assert_eq!(json["nextBefore"], MONDAY - size * HOUR);
        assert_eq!(
            json["candles"][0].get("volume").is_none(),
            source == "bitget"
        );
        assert_eq!(json["candles"][0]["openTime"], json["nextBefore"]);
    }
}

#[test]
fn okx_spot_and_swap_history_use_base_units_and_leave_swap_weeks_for_daily_sums() {
    for (symbol, product, swap) in [
        ("BTC-USDT", "BTC-USDT", false),
        ("BTC-USDT-SWAP", "BTC-USDT-CRYPTO-PERP", true),
        ("MU-USDT-SWAP", "MU-USDT-PERP", true),
        ("XAU-USDT-SWAP", "XAU-USDT-COMMODITY-PERP", true),
    ] {
        for interval in ["1m", "6h", "12h", "1d", "1w"] {
            let series = json!(["okx", symbol, product, interval]).to_string();
            let target = Target::parse(&series).unwrap();
            for recent in [false, true] {
                let window = Window::new(&target, None, MONDAY, recent).unwrap();
                let limit = if swap && interval == "1w" && recent {
                    SNAPSHOT / 7
                } else {
                    SNAPSHOT
                };
                assert_eq!(window.limit, limit);
                let mut raw = response("okx", std::iter::once(MONDAY));
                raw["data"][0][5] = json!("682872");
                raw["data"][0][6] = json!("68.2872");
                raw["data"][0][8] = json!(if recent { "0" } else { "1" });
                let page = payload::page(&target, &window, &raw).unwrap();
                let expected = match (swap, interval) {
                    (false, _) => Some(682872.0),
                    (true, "1w") => None,
                    _ => Some(68.2872),
                };
                assert_eq!(
                    page.candles[0],
                    Candle {
                        open_time: MONDAY,
                        open: 100.0,
                        high: 110.0,
                        low: 95.0,
                        close: 105.0,
                        volume: expected,
                    }
                );
                let wire = serde_json::to_value(page).unwrap();
                assert_eq!(
                    wire["candles"][0].get("volume").is_none(),
                    expected.is_none()
                );
            }
        }
    }
}

#[test]
fn invalid_okx_swap_quantity_cannot_fall_back_to_contracts_or_advance_history() {
    for interval in ["1d", "1w"] {
        let series = series("okx", interval);
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, None, MONDAY, false).unwrap();
        let mut raw = response("okx", std::iter::once(MONDAY));
        raw["data"][0][5] = json!("124");
        for invalid in [Value::Null, json!(""), json!("-1"), json!("NaN"), json!(5)] {
            raw["data"][0][6] = invalid;
            assert_eq!(
                payload::page(&target, &window, &raw).unwrap_err().code,
                "malformed-response"
            );
        }
    }
}

#[test]
fn end_queries_skip_gaps_but_only_empty_older_lists_prove_origin() {
    for source in ["coinbase", "gate", "bybit", "okx", "bitget"] {
        let series = series(source, "1h");
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, Some(MONDAY), MONDAY, false).unwrap();
        let old = MONDAY - 2_000 * HOUR;
        let raw = response(source, [MONDAY, old, old].into_iter());
        let page = payload::page(&target, &window, &raw).unwrap();
        if target.end_only() {
            assert_eq!(page.candles.len(), 1);
            assert_eq!(page.next_before, old);
            let ignored = response(source, std::iter::once(MONDAY));
            assert!(payload::page(&target, &window, &ignored).is_err());
        } else {
            assert!(page.candles.is_empty());
            assert_eq!(page.next_before, window.start);
        }
        assert!(page.history_complete.is_none());
        for recent in [false, true] {
            let window = Window::new(&target, None, MONDAY, recent).unwrap();
            let empty = response(source, std::iter::empty());
            let page = payload::page(&target, &window, &empty).unwrap();
            assert_eq!(page.history_complete, target.end_only().then_some(!recent));
        }
    }
}

#[test]
fn aggregate_buckets_deduplicate_before_combining_and_do_not_fill_gaps() {
    for (interval, scale) in [("30m", 2), ("4h", 4), ("1w", 7)] {
        let series = series("coinbase", interval);
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, None, MONDAY, false).unwrap();
        assert_eq!(window.capacity, 240 / scale);
        let oldest = MONDAY - 2 * target.period;
        let raw = json!([
            [MONDAY / 1000, 99, 111, 100, 110, 1],
            [(oldest + window.native_period) / 1000, 97, 120, 100, 108, 2],
            [oldest / 1000, 90, 106, 104, 100, 3],
            [MONDAY / 1000, 1, 999, 1, 999, 100]
        ]);
        let page = payload::page(&target, &window, &raw).unwrap();
        assert_eq!(page.candles.len(), 2);
        assert_eq!(
            page.candles[0],
            Candle {
                open_time: oldest,
                open: 104.0,
                high: 120.0,
                low: 90.0,
                close: 108.0,
                volume: Some(5.0)
            }
        );
        assert_eq!(page.candles[1].high, 111.0);
        let mut no_quantity = raw;
        no_quantity[1][5] = json!("");
        assert_eq!(
            payload::page(&target, &window, &no_quantity)
                .unwrap()
                .candles[0]
                .volume,
            None
        );
        let older = Window::new(&target, Some(MONDAY + 1), MONDAY, false).unwrap();
        assert_eq!(older.capacity, 300 / scale);
        assert_eq!(older.end, MONDAY - 1);
        assert_eq!(older.start, MONDAY - (300 / scale) as i64 * target.period);
    }
}

#[test]
fn malformed_or_wrong_contract_rows_and_non_monday_weeks_cannot_advance() {
    for source in ["coinbase", "gate", "bybit", "okx", "bitget"] {
        let series = series(source, "1h");
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, None, MONDAY, true).unwrap();
        let mut raw = response(source, [MONDAY, MONDAY - HOUR].into_iter());
        match source {
            "bybit" => raw["result"]["symbol"] = json!("MUUSDT"),
            "bitget" => raw["data"][1][0] = json!((MONDAY - HOUR + 1).to_string()),
            "okx" => raw["data"][1][8] = json!("2"),
            "gate" => raw[1]["l"] = json!(120),
            _ => raw[1][2] = json!(20),
        }
        assert_eq!(
            payload::page(&target, &window, &raw).unwrap_err().code,
            "malformed-response"
        );
    }
    for source in ["bybit", "gate", "okx"] {
        let series = series(source, "1w");
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, None, MONDAY, false).unwrap();
        let raw = response(source, std::iter::once(MONDAY - DAY));
        assert!(payload::page(&target, &window, &raw).is_err());
    }
}

#[test]
fn provider_rate_limit_codes_survive_ipc_and_bitget_utc_checks_all_rows() {
    for (source, codes) in [("okx", ["50011", "50040"]), ("bitget", ["429", "25004"])] {
        let series = series(source, "1d");
        let target = Target::parse(&series).unwrap();
        let window = Window::new(&target, None, MONDAY, false).unwrap();
        for code in codes {
            let error = payload::page(&target, &window, &json!({"code":code})).unwrap_err();
            let wire = serde_json::to_value(error).unwrap();
            assert_eq!(wire["status"], 429);
            assert_eq!(wire["code"], "http");
        }
    }
    let mut raw = response("bitget", [MONDAY, MONDAY - DAY].into_iter());
    assert_eq!(bitget_open(&raw, MONDAY), Some(100.0));
    raw["data"][1][1] = json!("1e2");
    assert_eq!(bitget_open(&raw, MONDAY), None);
}

#[test]
fn origin_requires_an_exact_trade_or_matching_contract_creation_time() {
    let valid = json!([{"trade_id":1,"time":"2015-01-26T00:00:00.456789Z"}]);
    assert_eq!(request::first_trade(&valid), Some(1_422_230_400_456));
    for invalid in [
        json!([]),
        json!([{"trade_id":2,"time":"2015-01-26T00:00:00Z"}]),
        json!([{"trade_id":1,"time":"2015-01-26T00:00:00+00:00"}]),
        json!([{"trade_id":1,"time":"2015-02-31T00:00:00Z"}]),
    ] {
        assert_eq!(request::first_trade(&invalid), None);
    }
    let gate = json!({"name":"MU_USDT","create_time":"1700000000"});
    assert_eq!(
        request::gate_creation(&gate, "MU_USDT"),
        Some(1_700_000_000_000)
    );
    assert_eq!(request::gate_creation(&gate, "AMD_USDT"), None);
}

// The combined history used by the public chart is outside the documented
// trading API. Exercise both sides of the boundary with the app's HTTP client.
#[tokio::test]
#[ignore = "requires public OKX connectivity"]
async fn live_okx_reference_boundary() {
    let client = Market::new().unwrap().client;
    let series = r#"["okx","NVDA-USDT-SWAP","NVDA-USDT-PERP","1d"]"#;
    let mut before = 1_772_928_000_000; // 2026-03-08 UTC, after listing
    for (id, kind) in [
        Kind::History,
        Kind::History,
        Kind::Reference,
        Kind::Reference,
    ]
    .into_iter()
    .enumerate()
    {
        let request = HistoryRequest {
            id: id as u64,
            kind,
            series: series.to_owned(),
            before: Some(before),
        };
        let HistoryReply::Page(page) = query(&client, request).await.unwrap() else {
            panic!("Expected OKX history page")
        };
        if id == 1 {
            assert_eq!(page.history_complete, Some(true));
            assert!(page.candles.is_empty());
        } else {
            assert!(!page.candles.is_empty());
            assert!(page.candles.iter().all(|c| c.open_time < before
                && c.valid_prices()
                && c.volume.is_some() == (id == 0)));
            assert_eq!(page.next_before, page.candles[0].open_time);
            before = page.next_before;
        }
    }
}

#[tokio::test]
async fn cancellation_stops_pending_work_and_handles_reordered_ipc() {
    let requests = HistoryRequests::default();
    let waiting = std::future::pending::<Result<(), HistoryError>>();
    let (result, _) = tokio::join!(requests.run(11, waiting), async {
        tokio::task::yield_now().await;
        requests.cancel(11);
    });
    assert_eq!(result.unwrap_err().code, "aborted");
    requests.cancel(12);
    let cancelled = requests.run(12, async { Ok(42) }).await.unwrap_err();
    assert_eq!(cancelled.code, "aborted");
    assert_eq!(requests.run(13, async { Ok(42) }).await.unwrap(), 42);
    assert!(requests.0.lock().unwrap().running.is_empty());
}
