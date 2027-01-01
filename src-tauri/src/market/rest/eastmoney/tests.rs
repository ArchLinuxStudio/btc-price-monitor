use super::*;
use crate::market::{model::Subscriptions, selection::Book, Market};
use serde_json::json;

const CLOSE: i64 = 1_798_578_000_000; // 2026-12-29 16:00 ET
fn products() -> Vec<Product> {
    serde_json::from_value(json!([
        {"id":"DJIA-INDEX","symbol":"DJIA","marketType":"index","assetClass":"index",
         "quoteCurrency":"POINTS","venue":"eastmoney","eastmoneySymbol":"100.DJIA"},
        {"id":"DIA-ETF","symbol":"DIA","marketType":"etf","assetClass":"etf",
         "quoteCurrency":"USD","venue":"eastmoney","eastmoneySymbol":"107.DIA"}
    ]))
    .unwrap()
}

fn fixture() -> Value {
    json!({"rc":0,"data":{"diff":[
        {"f12":"DIA","f13":107,"f2":503.8,"f17":503.78,"f3":-0.06,"f124":1798578000},
        {"f12":"DJIA","f13":100,"f2":50455.94,"f17":50456.11,"f124":1798577985}
    ]}})
}

#[test]
fn only_two_exact_cash_instruments_can_be_polled() {
    let mut listings = products();
    let full = url(&listings).unwrap();
    assert_eq!(full.path(), "/api/qt/ulist.np/get");
    assert!(full
        .query_pairs()
        .any(|(k, v)| k == "secids" && v == "100.DJIA,107.DIA"));
    assert!(url(&listings[1..])
        .unwrap()
        .query_pairs()
        .any(|(k, v)| k == "secids" && v == "107.DIA"));
    assert!(listings.iter().all(|p| p.instrument("coinbase").is_none()));
    listings[0].quote_currency = Some("USD".into());
    assert!(url(&listings).is_none());
    listings[1].eastmoney_symbol = Some("100.DJIA".into());
    assert!(url(&listings[1..]).is_none());
    assert!(url(&[]).is_none());
}

#[test]
fn malformed_and_duplicate_quotes_do_not_replace_the_other_instrument() {
    let listings = products();
    let good = parse(&listings, &fixture(), CLOSE);
    assert_eq!(good.len(), 2);
    assert_eq!(good[0].0.price, 50455.94);
    assert_eq!(good[1].0.exchange_at, CLOSE);
    for (key, invalid) in [
        ("f2", json!("-")),
        ("f2", json!(0)),
        ("f13", json!(100)),
        ("f12", json!("DJIA")),
        ("f124", json!(1798579000)),
        ("f124", json!(1798578000000_i64)),
    ] {
        let mut changed = fixture();
        changed["data"]["diff"][0][key] = invalid;
        assert_eq!(parse(&listings, &changed, CLOSE), good[..1]);
    }
    let mut duplicate = fixture();
    duplicate["data"]["diff"]
        .as_array_mut()
        .unwrap()
        .push(fixture()["data"]["diff"][0].clone());
    assert_eq!(parse(&listings, &duplicate, CLOSE), good[..1]);
    assert!(parse(&listings, &json!({"rc":1,"data":fixture()["data"]}), CLOSE).is_empty());
}

#[test]
fn same_response_open_rollover_delay_and_breaks_do_not_create_false_changes() {
    let listings = products();
    let mut book = Book::new(Subscriptions::new(listings.clone()), false, CLOSE);
    let mut data = fixture();
    data["data"]["diff"][1]["f17"] = json!("-");
    let end = book
        .accept_cash(parse(&listings, &data, CLOSE), CLOSE)
        .unwrap();
    assert_eq!(end, CLOSE + 150_000);
    let snap = book.snapshot(CLOSE + 120_000);
    assert_eq!(snap.status, "closed");
    let dia = snap.prices["eastmoney:DIA-ETF"].as_ref().unwrap();
    assert_eq!(dia.change_utc, Some((503.8 / 503.78 - 1.0) * 100.0));
    assert!(snap.prices["eastmoney:DJIA-INDEX"]
        .as_ref()
        .unwrap()
        .change_utc
        .is_none());
    assert_eq!(book.selected_markets(CLOSE).count(), 0);
    assert_eq!(book.snapshot(end + 1).status, "reconnecting");
    let tomorrow = CLOSE + 4 * 3_600_000;
    assert!(book.snapshot(tomorrow).prices["eastmoney:DIA-ETF"]
        .as_ref()
        .unwrap()
        .change_utc
        .is_none());
    let mut next = Book::new(Subscriptions::new(listings.clone()), false, tomorrow);
    next.accept_cash(parse(&listings, &fixture(), tomorrow), tomorrow);
    assert!(next.opens.is_empty());
    assert_eq!(next.snapshot(tomorrow).status, "closed");
}

#[test]
fn delayed_feed_requires_recent_confirmation_and_rejects_regression() {
    let listings = products();
    let now = CLOSE - 3_600_000;
    let mut snap = fixture();
    for row in snap["data"]["diff"].as_array_mut().unwrap() {
        row["f124"] = json!(now / 1000 - 900);
    }
    let mut book = Book::new(Subscriptions::new(listings.clone()), false, now);
    assert!(book
        .accept_cash(parse(&listings, &snap, now), now)
        .is_none());
    assert_eq!(book.snapshot(now + 20_000).status, "live");
    assert_eq!(book.snapshot(now + 36_000).status, "reconnecting");
    snap["data"]["diff"][0]["f124"] = json!(now / 1000 - 901);
    snap["data"]["diff"][0]["f17"] = json!(1);
    book.accept_cash(parse(&listings, &snap, now + 40_000), now + 40_000);
    assert_eq!(book.snapshot(now + 40_000).status, "partial");
    assert_eq!(book.opens[&("eastmoney", "DIA-ETF".into())], 503.78);
    book.accept_cash(parse(&listings, &snap, now + 310_000), now + 310_000);
    assert_eq!(book.snapshot(now + 310_000).status, "reconnecting");
}

#[tokio::test]
#[ignore = "requires the Eastmoney public website"]
async fn live_eastmoney_quotes() {
    let client = Market::new().unwrap().clients.current();
    let listings = products();
    for sample in [&listings[..], &listings[1..]] {
        let quotes = fetch(&client, sample).await;
        println!("{:?}", quotes.items);
        assert_eq!(quotes.items.len(), sample.len());
        let mut book = Book::new(Subscriptions::new(sample.to_vec()), false, now_ms());
        book.accept_cash(quotes.items, now_ms());
        println!("Monitor {}", book.snapshot(now_ms()).status);
    }
}
