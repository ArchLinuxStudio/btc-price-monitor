use super::*;
use super::{model::Subscriptions, selection::Book};
use serde_json::json;
use std::time::Duration;
use tokio::time::timeout;

fn btc() -> Product {
    serde_json::from_value(json!({
        "id":"BTC-USD","symbol":"BTC","name":"Bitcoin","krakenSymbol":"BTC/USD",
        "bitstampSymbol":"btcusd","bitfinexSymbol":"tBTCUSD","fixed":false
    }))
    .unwrap()
}

fn chart_target(v: &str, listings: &[serde_json::Value]) -> Option<Product> {
    let field = format!("{v}Symbol");
    let item = listings
        .iter()
        .filter(|x| x[field.as_str()].is_string() && (v != "okx" || x["id"] == "BTC-USDT"))
        .min_by_key(|x| x["id"] != "TSLA-USDT-PERP")?;
    let id = item["id"].as_str()?;
    let wire = item[field.as_str()].as_str()?;
    let (symbol, kind, class, currency) = match v {
        "bitget" => (
            format!("{}/{}", &wire[..3], &wire[3..]),
            "cfd",
            "forex",
            &wire[3..],
        ),
        "okx" => ("BTC/USDT".into(), "spot", "crypto", "USDT"),
        _ => (
            format!("{}.P", id.strip_suffix("-USDT-PERP")?),
            "perpetual",
            "equity",
            "USDT",
        ),
    };
    serde_json::from_value(
        json!({"id":id,"symbol":symbol,"marketType":kind,"assetClass":class,
        "quoteCurrency":currency,"venue":v,(field):wire}),
    )
    .ok()
}

#[tokio::test]
#[ignore = "requires public exchange connectivity"]
async fn live_market_smoke() {
    let client = Market::new().unwrap().clients.current().as_ref().clone();
    let catalog = serde_json::to_value(catalog::load_catalog(&client).await.unwrap()).unwrap();
    let listings = catalog["products"].as_array().unwrap();
    println!(
        "{} products, availability {}",
        listings.len(),
        catalog["availability"]
    );
    let mut targets = vec![
        ("coinbase", btc()),
        ("kraken", btc()),
        ("bitstamp", btc()),
        ("bitfinex", btc()),
    ];
    for v in ["okx", "bybit", "gate", "bitget"] {
        if let Some(product) = chart_target(v, listings) {
            targets.push((v, product));
        }
    }
    let mut tasks = tokio::task::JoinSet::new();
    let (tx, mut rx) = mpsc::channel(64);
    let mut checks = tokio::task::JoinSet::new();
    for (venue, p) in targets {
        if REST_MARKETS.contains(&venue) {
            let client = client.clone();
            let prod = p.clone();
            checks.spawn(async move {
                let key =
                    json!([venue, prod.instrument(venue).unwrap(), prod.id, "1h"]).to_string();
                let request =
                    serde_json::from_value(json!({"id":1,"kind":"history","series":key})).unwrap();
                let (tick, page) = tokio::join!(
                    rest::tickers(&client, venue, std::slice::from_ref(&prod), now_ms()),
                    history::query(&client, request)
                );
                let candles = page.as_ref().map(|p| {
                    serde_json::to_value(p).unwrap()["candles"]
                        .as_array()
                        .unwrap()
                        .len()
                });
                println!(
                    "{venue} ticker {}, hourly bars {candles:?}",
                    !tick.0.is_empty()
                );
                !tick.0.is_empty() && candles.is_ok_and(|n| n > 0)
            });
        }
        if venue != "bitget" {
            tasks.spawn(socket::run(client.clone(), venue, vec![p], tx.clone()));
        }
    }
    let mut live = std::collections::HashSet::new();
    let _ = timeout(Duration::from_secs(16), async {
        while let Some(event) = rx.recv().await {
            if let Event::Status(v, status) = event {
                println!("{v} WS {status}");
            }
            if let Event::Quotes(batch) = event {
                for q in batch {
                    if live.insert(q.market_source.clone()) {
                        println!("{} WS quote", q.market_source);
                    }
                }
            }
        }
    })
    .await;
    let mut valid = 0;
    while let Some(done) = checks.join_next().await {
        valid += usize::from(done.unwrap());
    }
    assert!(valid > 0, "no provider returned both ticker and history");
    assert!(!live.is_empty(), "no live WS ticks");
}

fn tick(source: &str, price: f64, time: i64) -> Quote {
    Quote {
        asset: "BTC-USD".into(),
        price,
        source: source.into(),
        market_source: source.trim_end_matches("Rest").into(),
        exchange_at: time,
        received_at: time,
        transport: if source.ends_with("Rest") {
            "rest"
        } else {
            "ws"
        }
        .into(),
        source_label: source.into(),
    }
}

#[test]
fn same_replay_as_original_typescript_for_automatic_and_pinned_markets() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../tests/market-replay.json")).unwrap();
    let start = fixture["start"].as_i64().unwrap();
    let subs = Subscriptions::new(serde_json::from_value(fixture["products"].clone()).unwrap());
    let mut book = Book::new(subs, false, start);
    for v in ["coinbase", "kraken"] {
        book.opens
            .insert((v, "BTC-USD".into()), fixture["opens"][v].as_f64().unwrap());
    }
    for step in fixture["steps"].as_array().unwrap() {
        let now = start + step["at"].as_i64().unwrap();
        if let Some(v) = step["source"].as_str() {
            book.accept(tick(v, step["price"].as_f64().unwrap(), now), now);
        }
        let snapshot = book.snapshot(now);
        let q = snapshot.prices["BTC-USD"].as_ref().unwrap();
        let change = |key: &str| {
            snapshot.prices[key]
                .as_ref()
                .and_then(|q| q.change_utc)
                .map(|p| p.round() as i64)
        };
        assert_eq!(
            json!([
                snapshot.status,
                q.quote.source,
                q.stale,
                change("BTC-USD"),
                change("kraken:BTC-USD")
            ]),
            step["expected"]
        );
    }
}

#[test]
fn pinned_rows_share_exact_pairs_and_ignore_mixed_or_missing_instruments() {
    let mut pin = btc();
    pin.venue = Some("coinbase".into());
    let old = Subscriptions::new(vec![btc()]);
    let mut book = Book::new(old, false, DAY);
    book.accept(tick("coinbase", 100.0, DAY), DAY);
    let next = Subscriptions::new(vec![pin.clone(), btc()]);
    assert!(book.subs.same_instruments(&next));
    book.replace(next, 1);
    assert_eq!(
        book.snapshot(DAY).prices["coinbase:BTC-USD"]
            .as_ref()
            .unwrap()
            .quote
            .price,
        100.0
    );
    pin.venue_unavailable = true;
    let next = Subscriptions::new(vec![pin]);
    assert!(!book.subs.same_instruments(&next));
    book.replace(next, 2);
    book.accept(tick("coinbase", 200.0, DAY), DAY);
    assert!(book.snapshot(DAY).prices["coinbase:BTC-USD"].is_none());
    book.replace(Subscriptions::new(vec![]), 3);
    assert!(book.subs.listings.is_empty());
    assert!(book.snapshot(DAY).prices.is_empty());
}

#[test]
fn chart_accepts_only_one_exact_supported_product_and_rejects_older_ticks() {
    assert_eq!(validate_scope("main", &[]), Ok(false));
    assert!(validate_scope("settings", &[btc()]).is_err());
    assert!(validate_scope("chart", &[btc()]).is_err());
    let mut pin = btc();
    pin.venue = Some("coinbase".into());
    assert_eq!(
        validate_scope("chart", std::slice::from_ref(&pin)),
        Ok(true)
    );
    assert!(validate_scope("chart", &[pin.clone(), pin.clone()]).is_err());
    let mut book = Book::new(Subscriptions::new(vec![pin.clone()]), true, DAY);
    book.accept(tick("coinbase", 200.0, DAY + 100), DAY + 100);
    book.accept(tick("coinbase", 100.0, DAY), DAY + 200);
    book.accept(tick("kraken", 300.0, DAY + 300), DAY + 300);
    assert_eq!(
        book.snapshot(DAY + 400).prices["coinbase:BTC-USD"]
            .as_ref()
            .unwrap()
            .quote
            .price,
        200.0
    );
    pin.id = "BTC-USD/../../ticker".into();
    assert!(validate_scope("chart", &[pin]).is_err());
}

fn usd_cnh() -> Product {
    serde_json::from_value(json!({
        "id":"USD-CNH-CFD","symbol":"USD/CNH","marketType":"cfd",
        "assetClass":"forex","quoteCurrency":"CNH","bitgetSymbol":"USDCNH","venue":"bitget"
    }))
    .unwrap()
}

fn cnh_bid(time: i64) -> Quote {
    Quote {
        asset: "USD-CNH-CFD".into(),
        ..tick("bitgetRest", 7.1, time)
    }
}

#[test]
fn bitget_requires_both_a_recent_confirmation_and_a_bid_within_90_seconds() {
    for chart in [false, true] {
        let mut book = Book::new(Subscriptions::new(vec![usd_cnh()]), chart, DAY);
        book.accept(cnh_bid(DAY), DAY);
        book.accept(cnh_bid(DAY), DAY + 5_000);
        book.accept(cnh_bid(DAY - 1), DAY + 15_000);
        assert_eq!(book.snapshot(DAY + 17_000).status, "live");
        assert_eq!(book.snapshot(DAY + 17_001).status, "reconnecting");

        for elapsed in (20_000..=90_000).step_by(5_000) {
            book.accept(cnh_bid(DAY), DAY + elapsed);
            assert_eq!(book.snapshot(DAY + elapsed).status, "live");
        }
        let confirmed = book.snapshot(DAY + 90_000);
        let row = confirmed.prices["bitget:USD-CNH-CFD"].as_ref().unwrap();
        assert_eq!(confirmed.status, "live");
        assert!(!row.stale);
        assert_eq!(row.quote, cnh_bid(DAY));
        assert_eq!(confirmed.last_update_at, Some(DAY));
        assert_eq!(book.snapshot(DAY + 90_001).status, "reconnecting");
        book.accept(cnh_bid(DAY), DAY + 91_000);
        assert_eq!(book.snapshot(DAY + 91_000).status, "reconnecting");
        book.accept(cnh_bid(DAY + 92_000), DAY + 92_000);
        assert_eq!(book.snapshot(DAY + 92_000).status, "live");
    }
}

#[test]
fn mixed_watchlist_only_turns_partial_when_a_bitget_deadline_passes() {
    let mut book = Book::new(Subscriptions::new(vec![btc(), usd_cnh()]), false, DAY);
    for elapsed in (0..=45_000).step_by(5_000) {
        let now = DAY + elapsed;
        book.accept(tick("coinbase", 100.0, now), now);
        book.accept(cnh_bid(DAY), now);
        assert_eq!(book.snapshot(now).status, "live");
    }
    book.accept(tick("coinbase", 100.0, DAY + 55_000), DAY + 55_000);
    assert_eq!(book.snapshot(DAY + 57_000).status, "live");
    let interrupted = book.snapshot(DAY + 57_001);
    assert_eq!(interrupted.status, "partial");
    assert!(
        interrupted.prices["bitget:USD-CNH-CFD"]
            .as_ref()
            .unwrap()
            .stale
    );
    assert!(!interrupted.prices["BTC-USD"].as_ref().unwrap().stale);

    book.accept(cnh_bid(DAY), DAY + 60_000);
    assert_eq!(book.snapshot(DAY + 60_000).status, "live");
    book.accept(tick("coinbase", 100.0, DAY + 90_000), DAY + 90_000);
    book.accept(cnh_bid(DAY), DAY + 90_000);
    assert_eq!(book.snapshot(DAY + 90_000).status, "live");
    assert_eq!(book.snapshot(DAY + 90_001).status, "partial");
    book.accept(cnh_bid(DAY + 95_000), DAY + 95_000);
    assert_eq!(book.snapshot(DAY + 95_000).status, "live");
}

#[test]
fn repeated_coinbase_rest_snapshot_still_expires_after_12_seconds() {
    let mut book = Book::new(Subscriptions::new(vec![btc()]), false, DAY);
    book.accept(tick("coinbaseRest", 100.0, DAY), DAY);
    book.accept(tick("coinbaseRest", 100.0, DAY), DAY + 10_000);
    assert_eq!(book.snapshot(DAY + 12_000).status, "live");
    assert_eq!(book.snapshot(DAY + 12_001).status, "reconnecting");
}

#[test]
fn fx_break_lasts_only_until_next_open_or_confirmation_expiry() {
    let ms = |s: &str| {
        chrono::DateTime::parse_from_rfc3339(s)
            .unwrap()
            .timestamp_millis()
    };
    let close = ms("2026-03-06T21:57:00Z");
    let open = ms("2026-03-08T21:00:00Z");
    assert_eq!(
        forex::confirmed_break("USDCNH", close, open - 1),
        Some(close..open)
    );
    assert!(forex::confirmed_break("USDCNH", close - 300_001, close).is_none());
    let mut book = Book::new(Subscriptions::new(vec![usd_cnh()]), false, open - 60_000);
    book.accept(cnh_bid(close), open - 60_000);
    assert_eq!(book.snapshot(open - 59_000).status, "closed");
    assert_eq!(book.snapshot(open - 48_000).status, "reconnecting");
    let mut chart = Book::new(Subscriptions::new(vec![usd_cnh()]), true, open - 60_000);
    chart.accept(cnh_bid(close), open - 60_000);
    assert_eq!(chart.snapshot(open - 59_000).status, "reconnecting");

    let close = ms("2026-03-05T21:58:00Z");
    let open = ms("2026-03-05T22:00:00Z");
    let mut book = Book::new(Subscriptions::new(vec![usd_cnh()]), false, close);
    book.accept(cnh_bid(close), open - 5_000);
    assert_eq!(book.snapshot(open - 1).status, "closed");
    book.accept(cnh_bid(close), open);
    assert_eq!(book.snapshot(open).status, "reconnecting");
    book.accept(cnh_bid(open), open);
    assert_eq!(book.snapshot(open).status, "live");
}

#[tokio::test(start_paused = true)]
async fn native_channel_delivers_revision_and_stops_when_webview_releases_session() {
    use tauri::ipc::InvokeResponseBody;
    let (control, commands) = mpsc::unbounded_channel();
    let (tx, mut frames) = mpsc::unbounded_channel();
    let channel = Channel::<Snapshot>::new(move |body| {
        let InvokeResponseBody::Json(raw) = body else {
            panic!("expected a JSON market snapshot")
        };
        tx.send(serde_json::from_str::<serde_json::Value>(&raw).unwrap())
            .unwrap();
        Ok(())
    });
    let task = tokio::spawn(engine::run(
        Market::new().unwrap().clients,
        vec![],
        false,
        commands,
        channel,
    ));
    let idle = frames.recv().await.unwrap();
    assert_eq!(idle["status"], "offline");
    assert_eq!(idle["prices"], json!({}));
    assert_eq!(idle["sources"]["coinbase"], "idle");
    assert_eq!(idle["sources"]["bitgetRest"], "idle");
    let mut unavailable = btc();
    unavailable.venue = Some("coinbase".into());
    unavailable.venue_unavailable = true;
    control
        .send(Control::Replace {
            products: vec![unavailable],
            revision: 1,
        })
        .unwrap();
    let changed = frames.recv().await.unwrap();
    assert_eq!(changed["revision"], 1);
    assert_eq!(changed["prices"], json!({"coinbase:BTC-USD":null}));
    drop(control);
    timeout(Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap();
    assert!(frames.recv().await.is_none());
}
