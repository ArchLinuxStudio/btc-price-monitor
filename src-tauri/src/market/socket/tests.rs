use super::*;
use serde_json::{json, Value};
use tokio::{io::DuplexStream, sync::mpsc};
use tokio_tungstenite::tungstenite::protocol::Role;

fn config(source: &'static str, mappings: &[(&str, &str)]) -> Config {
    Config::new(
        source,
        mappings
            .iter()
            .map(|&(symbol, asset)| (symbol.into(), asset.into())),
    )
    .unwrap()
}

fn parse(parser: &mut Parser<'_>, payload: Value, now: i64) -> Option<Event> {
    parser.parse(payload.to_string().as_bytes(), now).unwrap()
}

fn tick(parser: &mut Parser<'_>, payload: Value, now: i64) -> Quote {
    let Some(Event::Quotes(mut quotes)) = parse(parser, payload, now) else {
        panic!("expected a quote")
    };
    assert_eq!(quotes.len(), 1);
    quotes.pop().unwrap()
}

#[test]
fn allowlist_keeps_rest_only_sources_and_empty_sets_offline() {
    assert!(Config::new("bitget", [("USDCNH".into(), "USD-CNH-CFD".into())]).is_none());
    assert!(Config::new(
        "wss://example.invalid",
        [("BTC-USD".into(), "BTC-USD".into())]
    )
    .is_none());
    assert!(Config::new("coinbase", []).is_none());
    let config = config(
        "coinbase",
        &[("BTC-USD", "BTC-USD"), ("BTC-USD", "BTC-USD")],
    );
    assert_eq!(
        config.subscriptions(0),
        vec![
            json!({"type":"subscribe", "channel":"ticker", "product_ids":["BTC-USD"]}),
            json!({"type":"subscribe","channel":"heartbeats"}),
        ]
    );
}

#[test]
fn coinbase_and_kraken_parse_only_mapped_real_usd_trades() {
    let us = config("coinbase", &[("BTC-USD", "BTC-USD")]);
    let mut parser = Parser::new(&us);
    assert!(parser.parse(b"bad json", 123).unwrap().is_none());
    assert!(parse(&mut parser, json!({"channel":"heartbeats"}), 123).is_none());
    let q = tick(
        &mut parser,
        json!({
            "channel":"ticker", "timestamp":"1970-01-01T00:00:01.123456789Z",
            "events":[null,{"tickers":[
                {"product_id":"BTC-USDT", "price":"123"},
                {"product_id":"BTC-USD", "price":"0"},
                {"product_id":"BTC-USD", "price":"NaN"},
                {"product_id":"BTC-USD", "price":"118642.38","price_percent_chg_24_h":"2.47"}
            ]}]
        }),
        1300,
    );
    assert_eq!(
        (
            q.source.as_str(),
            q.market_source.as_str(),
            q.transport.as_str(),
            q.source_label.as_str()
        ),
        ("coinbase", "coinbase", "ws", "Coinbase")
    );
    assert_eq!(
        (q.asset.as_str(), q.exchange_at, q.received_at, q.price),
        ("BTC-USD", 1123, 1300, 118642.38)
    );

    let kraken = config("kraken", &[("ETH/USD", "ETH-USD")]);
    assert_eq!(
        kraken.subscriptions(0)[0]["params"],
        json!({
            "channel":"ticker", "symbol":["ETH/USD"], "event_trigger":"trades", "snapshot":true
        })
    );
    assert_eq!(
        kraken.ping(2_147_483_649).unwrap(),
        json!({"method":"ping","req_id":2}).to_string()
    );
    let q = tick(
        &mut Parser::new(&kraken),
        json!({"channel":"ticker","data":[
            {"symbol":"ETH/USD","last":4300.2,"change_pct":-2.4},
            {"symbol":"ETH/USDT","last":4300.1}
        ]}),
        1300,
    );
    assert_eq!(
        (q.asset.as_str(), q.exchange_at, q.price),
        ("ETH-USD", 1300, 4300.2)
    );
}

#[test]
fn bitstamp_preserves_microsecond_priority() {
    let source = config("bitstamp", &[("solusd", "SOL-USD")]);
    assert_eq!(
        source.subscriptions(0)[0],
        json!({"event":"bts:subscribe","data":{"channel":"live_trades_solusd"}})
    );
    let mut parser = Parser::new(&source);
    let q = tick(
        &mut parser,
        json!({"event":"trade","channel":"live_trades_solusd",
            "data":{"price_str":"181.25","price":181.3,"microtimestamp":"1787391000123456","timestamp":"1787391000"}
        }),
        1787391000500,
    );
    assert_eq!(
        (q.asset.as_str(), q.price, q.exchange_at),
        ("SOL-USD", 181.25, 1787391000123)
    );
    assert!(parse(
        &mut parser,
        json!({"event":"trade","channel":"live_trades_solusdt",
        "data":{"price":100}}),
        1
    )
    .is_none());
}

#[test]
fn perpetual_aliases_and_fresh_gate_subscription_time() {
    let bybit = config("bybit", &[("AMDSTOCKUSDT", "AMD-USDT-PERP")]);
    assert_eq!(
        bybit.subscriptions(1)[0]["args"],
        json!(["tickers.AMDSTOCKUSDT"])
    );
    assert_eq!(bybit.ping(0).unwrap(), r#"{"op":"ping"}"#);
    let mut parser = Parser::new(&bybit);
    assert!(parser.awaiting_ack());
    parse(&mut parser, json!({"op":"subscribe","success":true}), 1);
    assert!(!parser.awaiting_ack());
    let q = tick(
        &mut parser,
        json!({"topic":"tickers.AMDSTOCKUSDT", "ts":1200,
        "data":{"symbol":"AMDSTOCKUSDT","lastPrice":"932.10"}}),
        1300,
    );
    assert_eq!(
        (
            q.asset.as_str(),
            q.source_label.as_str(),
            q.price,
            q.exchange_at
        ),
        ("AMD-USDT-PERP", "Bybit Perp", 932.1, 1200)
    );
    assert!(parse(
        &mut parser,
        json!({"topic":"tickers.AMDUSDT",
        "data":{"symbol":"AMDSTOCKUSDT","lastPrice":"1"}}),
        1300
    )
    .is_none());
    let gate = config("gate", &[("AMD_USDT", "AMD-USDT-PERP")]);
    assert_eq!(
        gate.subscriptions(1001)[0],
        json!({
            "channel":"futures.tickers","time":1,"payload":["AMD_USDT"],"event":"subscribe"
        })
    );
    assert_eq!(gate.subscriptions(2123)[0]["time"], 2);
    let mut parser = Parser::new(&gate);
    parse(
        &mut parser,
        json!({"channel":"futures.tickers","event":"subscribe","error":null,"result":{"status":"success"}}),
        1,
    );
    assert!(!parser.awaiting_ack());
    let q = tick(
        &mut parser,
        json!({
            "time":1,"time_ms":1456,"channel":"futures.tickers","event":"update",
            "result":[{"contract":"AMD_USDT","last":"931.77"},{"contract":"OTHER_USDT","last":"100"}]
        }),
        1500,
    );
    assert_eq!(
        (q.asset.as_str(), q.price, q.exchange_at),
        ("AMD-USDT-PERP", 931.77, 1456)
    );
}

#[test]
fn okx_batches_and_distinct_acks_include_every_instrument() {
    let source = Config::new(
        "okx",
        (0..201).map(|i| (format!("X{i}-USDT"), format!("X{i}-USDT"))),
    )
    .unwrap();
    let requests = source.subscriptions(0);
    assert_eq!(
        requests
            .iter()
            .map(|r| r["args"].as_array().unwrap().len())
            .collect::<Vec<_>>(),
        [100, 100, 1]
    );
    assert_eq!(source.ping(0).unwrap(), "ping");
    let mut parser = Parser::new(&source);
    assert!(parser.parse(b"pong", 1).unwrap().is_none());
    for i in (0..200).chain([199, 201]) {
        parse(
            &mut parser,
            json!({"event":"subscribe", "arg":{"channel":"tickers","instId":format!("X{i}-USDT")}}),
            1,
        );
    }
    assert!(parser.awaiting_ack());
    parse(
        &mut parser,
        json!({"event":"subscribe","arg":{"channel":"tickers","instId":"X200-USDT"}}),
        1,
    );
    assert!(!parser.awaiting_ack());
    let q = tick(
        &mut parser,
        json!({
            "arg":{"channel":"tickers","instId":"X200-USDT"},
            "data":[
                {"instId":"X199-USDT","last":"42","ts":"100"},
                {"instId":"X200-USDT","last":"42","ts":"0"},
                {"instId":"X200-USDT","last":"42"},
                {"instId":"X200-USDT","last":"42.50","ts":"105"}
            ]
        }),
        110,
    );
    assert_eq!(
        (q.asset.as_str(), q.price, q.exchange_at),
        ("X200-USDT", 42.5, 105)
    );
}

#[test]
fn rejected_subscriptions_require_reconnect() {
    for (id, message) in [
        ("bybit", json!({"op":"subscribe","success":false})),
        (
            "gate",
            json!({"event":"subscribe","channel":"futures.tickers","error":{"code":7}}),
        ),
        ("bitfinex", json!({"event":"error","code":10301})),
        ("okx", json!({"event":"error","code":"50011"})),
    ] {
        let config = config(id, &[("SYMBOL", "PRODUCT")]);
        assert!(Parser::new(&config)
            .parse(message.to_string().as_bytes(), 0)
            .is_err());
    }
}

#[test]
fn bitfinex_rebinds_channels_and_separates_trades_from_daily_candles() {
    let config = config("bitfinex", &[("tBTCUSD", "BTC-USD")]);
    assert_eq!(
        config.subscriptions(0),
        vec![
            json!({"event":"subscribe","channel":"trades","symbol":"tBTCUSD"}),
            json!({"event":"subscribe","channel":"candles","key":"trade:1D:tBTCUSD"}),
        ]
    );
    let mut parser = Parser::new(&config);
    let day = 1_787_961_600_000_i64;
    let now = day + 20_000;
    let trades = json!({"event":"subscribed","channel":"trades","chanId":41,"symbol":"tBTCUSD"});
    parse(&mut parser, trades.clone(), now);
    parse(&mut parser, trades, now);
    assert!(parser.awaiting_ack());
    parse(
        &mut parser,
        json!({"event":"subscribed","channel":"candles","chanId":52,"key":"trade:1D:tBTCUSD"}),
        now,
    );
    assert!(!parser.awaiting_ack());
    assert!(parse(&mut parser, json!([41, "hb"]), now).is_none());
    let q = tick(
        &mut parser,
        json!([
            41,
            [
                [1001, day + 2000, 2, "180.10"],
                [1002, day + 4000, -1, "181.20"],
                [1003, day + 3000, 1, "180.80"]
            ]
        ]),
        now,
    );
    assert_eq!(
        (q.exchange_at, q.received_at, q.price),
        (day + 4000, day + 4000, 181.2)
    );
    for update in ["te", "tu"] {
        let packet = json!([41, update, [1004, day + 5000, -0.5, "182.50"]]);
        let q = tick(&mut parser, packet.clone(), now);
        assert_eq!(
            (q.exchange_at, q.received_at, q.price),
            (day + 5000, now, 182.5)
        );
        assert!(parse(&mut Parser::new(&config), packet, now).is_none());
    }
    assert!(parse(&mut parser, json!([52, [day, 2, 3, 4, 5, 0]]), now).is_none());
    assert!(parse(
        &mut parser,
        json!([52, [day - 86_400_000, 2, 3, 4, 5, 1]]),
        now
    )
    .is_none());
    let candle = parse(
        &mut parser,
        json!([
            52,
            [
                [day - 86_400_000, 100, 110, 120, 90, 5],
                [day, "115.50", 118, 120, 110, 4]
            ]
        ]),
        now,
    );
    assert!(
        matches!(candle,Some(Event::Open{source:"bitfinex",asset,day_start,price})
        if asset == "BTC-USD" && day_start == day && price == 115.5)
    );
}

#[test]
fn watchdog_uses_trade_receipt_for_sentinels_and_ignores_quiet_products() {
    let opened = Instant::now();
    let recent = opened + Duration::from_secs(21);
    let coinbase = config(
        "coinbase",
        &[("BTC-USD", "BTC-USD"), ("SOL-USD", "SOL-USD")],
    );
    let mut watchdog = Watchdog::new(&coinbase, opened);
    assert!(watchdog.expired(&coinbase, opened + Duration::from_secs(11)));
    watchdog.last_message = recent;
    assert!(watchdog.expired(&coinbase, recent));
    let event = parse(
        &mut Parser::new(&coinbase),
        json!({"channel":"ticker","events":[
            {"tickers":[{"product_id":"BTC-USD","price":"1"}]}
        ]}),
        123,
    )
    .unwrap();
    watchdog.record(&event);
    assert!(!watchdog.expired(&coinbase, recent));

    let bitfinex = config("bitfinex", &[("tETHUSD", "ETH-USD")]);
    let mut watchdog = Watchdog::new(&bitfinex, opened);
    let recent = opened + Duration::from_secs(31);
    watchdog.last_message = recent;
    watchdog.record(&Event::Open {
        source: "bitfinex",
        asset: "ETH-USD".into(),
        day_start: 0,
        price: 100.0,
    });
    assert!(watchdog.expired(&bitfinex, recent));
}

#[test]
fn exponential_delay_is_jittered_and_bounded() {
    assert_eq!(backoff(0, 0.5), Duration::from_millis(500));
    assert_eq!(backoff(4, 0.5), Duration::from_secs(8));
    assert_eq!(backoff(u32::MAX, 0.5), Duration::from_secs(30));
    assert!(backoff(2, 0.0) < backoff(2, 1.0));
}

type Peer = WebSocketStream<DuplexStream>;

async fn peers() -> (Peer, Peer) {
    let (a, b) = tokio::io::duplex(8192);
    tokio::join!(
        Peer::from_raw_socket(a, Role::Client, None),
        Peer::from_raw_socket(b, Role::Server, None)
    )
}

#[tokio::test(start_paused = true)]
async fn missing_ack_times_out_even_with_pongs() {
    let config = config("okx", &[("BTC-USDT", "BTC-USDT")]);
    let (client, mut server) = peers().await;
    let (tx, mut rx) = mpsc::channel(10);
    let mut failures = 2;
    let started = Instant::now();
    tokio::join!(session(&config, &tx, client, &mut failures), async {
        assert!(matches!(
            rx.recv().await,
            Some(Event::Status("okx", "open"))
        ));
        let payload = server.next().await.unwrap().unwrap().into_data();
        assert_eq!(
            serde_json::from_slice::<Value>(&payload).unwrap(),
            config.subscriptions(0)[0]
        );
        assert_eq!(server.next().await.unwrap().unwrap(), Message::text("ping"));
        server.send(Message::text("pong")).await.unwrap();
    });
    assert_eq!(started.elapsed(), ACK);
    assert_eq!(failures, 2);
}

#[tokio::test(start_paused = true)]
async fn failed_handshake_retries_and_receiver_cancels_next_handshake() {
    let config = config("bybit", &[("MUUSDT", "MU-USDT-PERP")]);
    let (tx, mut rx) = mpsc::channel(10);
    let started = Instant::now();
    tokio::join!(
        supervise(&config, &tx, std::future::pending::<Option<Peer>>),
        async move {
            assert!(matches!(
                rx.recv().await,
                Some(Event::Status("bybit", "connecting"))
            ));
            assert!(matches!(
                rx.recv().await,
                Some(Event::Status("bybit", "reconnecting"))
            ));
            assert_eq!(started.elapsed(), HANDSHAKE);
            sleep(Duration::from_secs(1)).await;
            drop(rx);
        }
    );
    assert_eq!(started.elapsed(), HANDSHAKE + Duration::from_secs(1));
}

#[tokio::test(start_paused = true)]
async fn in_memory_sockets_reconnect_resubscribe_and_forward_binary_quotes() {
    let config = config("bybit", &[("MUUSDT", "MU-USDT-PERP")]);
    let (a, mut first) = peers().await;
    let (b, mut second) = peers().await;
    let mut connections = [a, b].into_iter();
    let (tx, mut rx) = mpsc::channel(10);
    tokio::join!(
        supervise(&config, &tx, || std::future::ready(connections.next())),
        async move {
            assert!(matches!(
                rx.recv().await,
                Some(Event::Status("bybit", "connecting"))
            ));
            assert!(matches!(
                rx.recv().await,
                Some(Event::Status("bybit", "open"))
            ));
            let original = first.next().await.unwrap().unwrap();
            first
                .send(Message::text(r#"{"op":"subscribe","success":false}"#))
                .await
                .unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Event::Status("bybit", "reconnecting"))
            ));
            let start = Instant::now();
            assert!(matches!(
                rx.recv().await,
                Some(Event::Status("bybit", "open"))
            ));
            assert!((375..=626).contains(&start.elapsed().as_millis()));
            assert_eq!(second.next().await.unwrap().unwrap(), original);
            second
                .send(Message::text(r#"{"op":"subscribe","success":true}"#))
                .await
                .unwrap();
            let data = json!({"topic":"tickers.MUUSDT","ts":1000,"data":{"symbol":"MUUSDT","lastPrice":"99.5"}});
            second
                .send(Message::binary(data.to_string().into_bytes()))
                .await
                .unwrap();
            assert!(
                matches!(rx.recv().await, Some(Event::Quotes(rows)) if rows.len() == 1
                && rows[0].asset == "MU-USDT-PERP" && rows[0].price == 99.5)
            );
            drop(rx);
        }
    );
}
