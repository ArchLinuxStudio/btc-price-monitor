use super::*;
use serde_json::{json, Value};

fn legacy_sample() -> Value {
    let anchor = json!({"time": 1000, "price": 0.0001});
    let market = json!({"source":"okx", "productId":"ETH-USDT",
        "drawings":[{"tool":"horizontal-ray","start":anchor},
        {"tool":"channel","start":anchor,"end":anchor,"third":anchor}]});
    let conflict = json!({"source":"okx","productId":"ETH-USDT","drawings":[],
        "id":"01234567-abcd-4abc-8ef0-0123456789ab","createdAt":1000});
    json!({"version":1,"markets":[market],"conflicts":[conflict]})
}

#[test]
fn legacy_snapshots_are_strictly_validated_and_read_only() {
    let valid = legacy_sample();
    assert!(validate_snapshot(&valid.to_string(), Transfer::Pull).is_ok());
    assert!(validate_snapshot(&valid.to_string(), Transfer::Push).is_err());
    let mut cases = Vec::new();
    let mut duplicate = valid.clone();
    duplicate["markets"]
        .as_array_mut()
        .unwrap()
        .push(valid["markets"][0].clone());
    cases.push(duplicate);
    let mut duplicate = valid.clone();
    duplicate["conflicts"]
        .as_array_mut()
        .unwrap()
        .push(valid["conflicts"][0].clone());
    cases.push(duplicate);
    for (pointer, bad) in [
        ("/version", json!(2)),
        ("/markets/0/source", json!("elsewhere")),
        ("/markets/0/productId", json!("../private")),
        ("/markets/0/drawings/1/tool", json!("text")),
        ("/markets/0/drawings/1/third", Value::Null),
        ("/markets/0/drawings/0/start/price", json!(-1)),
        (
            "/markets/0/drawings/0/start/time",
            json!(8_640_000_000_000_001u64),
        ),
        ("/conflicts/0/id", json!("not-a-v4-uuid")),
    ] {
        let mut invalid = valid.clone();
        *invalid.pointer_mut(pointer).unwrap() = bad;
        cases.push(invalid);
    }
    let mut invalid = valid.clone();
    invalid["markets"][0]["updatedAt"] = json!(0);
    cases.push(invalid);
    let mut invalid = valid;
    invalid["markets"][0]["drawings"][0]["extra"] = json!("unrelated data");
    cases.push(invalid);
    for case in cases {
        assert!(
            validate_snapshot(&case.to_string(), Transfer::Pull).is_err(),
            "{case}"
        );
    }
}

#[test]
fn drawing_tools_require_exact_anchor_counts_in_both_directions() {
    let anchor = json!({"time":1000,"price":2540.13});
    for (tool, count) in [
        ("cross-line", 1),
        ("arrow-up", 1),
        ("arrow-down", 1),
        ("arrow", 2),
        ("arrow-marker", 2),
        ("triangle", 3),
        ("pitchfork", 3),
        ("fib-extension", 3),
        ("fib-time-zone", 2),
        ("trend-fib-time", 3),
        ("date-range", 2),
        ("price-range", 2),
        ("circle", 2),
        ("ellipse", 3),
        ("curve", 3),
        ("arc", 3),
        ("rotated-rectangle", 3),
        ("double-curve", 4),
    ] {
        let mut drawing = json!({"tool":tool});
        for (index, field) in ["start", "end", "third", "fourth", "fifth"]
            .iter()
            .enumerate()
        {
            drawing[*field] = anchor.clone();
            let content = json!({"version":2,"markets":[{"source":"okx","productId":"ETH-USDT",
                "updatedAt":1000,"drawings":[drawing]}]})
            .to_string();
            for transfer in [Transfer::Pull, Transfer::Push] {
                assert_eq!(
                    validate_snapshot(&content, transfer).is_ok(),
                    index + 1 == count,
                    "{content}"
                );
            }
        }
    }
}

#[test]
fn optional_drawing_lock_must_be_boolean_on_upload_and_download() {
    let anchor = json!({"time":1000,"price":2540.13});
    for mut drawing in [
        json!({"tool":"vertical","start":anchor}),
        json!({"tool":"text","start":anchor,"text":"观察"}),
        json!({"tool":"trend","start":anchor,"end":anchor}),
        json!({"tool":"triangle","start":anchor,"end":anchor,"third":anchor}),
        json!({"tool":"fib-time-zone","start":anchor,"end":anchor}),
        json!({"tool":"trend-fib-time","start":anchor,"end":anchor,"third":anchor}),
        json!({"tool":"date-range","start":anchor,"end":anchor}),
        json!({"tool":"price-range","start":anchor,"end":anchor}),
        json!({"tool":"circle","start":anchor,"end":anchor}),
        json!({"tool":"ellipse","start":anchor,"end":anchor,"third":anchor}),
        json!({"tool":"curve","start":anchor,"end":anchor,"third":anchor}),
        json!({"tool":"brush","start":anchor,"points":[anchor]}),
        json!({"tool":"highlighter","start":anchor,"points":[anchor]}),
        json!({"tool":"double-curve","start":anchor,"end":anchor,"third":anchor,"fourth":anchor}),
        json!({"tool":"path","start":anchor,"points":[anchor]}),
    ] {
        for value in [
            json!(true),
            json!(false),
            json!(null),
            json!(1),
            json!("true"),
            json!({}),
            json!([]),
        ] {
            let valid = value.is_boolean();
            drawing["locked"] = value;
            let content = json!({"version":2,"markets":[{"source":"okx","productId":"ETH-USDT",
                "updatedAt":1000,"drawings":[drawing]}]})
            .to_string();
            for transfer in [Transfer::Pull, Transfer::Push] {
                assert_eq!(
                    validate_snapshot(&content, transfer).is_ok(),
                    valid,
                    "{content}"
                );
            }
        }
    }
}

#[test]
fn strokes_and_multi_point_paths_require_a_start_and_one_to_512_valid_samples() {
    let start = json!({"time":1000,"price":21});
    let point = json!({"time":2000,"price":22});
    let check = |drawing: Value, valid: bool| {
        let content = json!({"version":2,"markets":[{"source":"okx","productId":"ETH-USDT",
            "updatedAt":1000,"drawings":[drawing]}]})
        .to_string();
        for transfer in [Transfer::Pull, Transfer::Push] {
            assert_eq!(validate_snapshot(&content, transfer).is_ok(), valid);
        }
    };
    for tool in ["brush", "highlighter", "path", "polyline"] {
        for (count, valid) in [(0, false), (1, true), (512, true), (513, false)] {
            let points = vec![point.clone(); count];
            check(json!({"tool":tool,"start":start,"points":points}), valid);
        }
        let bad_price = json!({"time":3000,"price":-1});
        let bad_time = json!({"time":MAX_TIMESTAMP + 1,"price":0});
        for invalid in [
            json!({"tool":tool,"start":start}),
            json!({"tool":tool,"points":[point]}),
            json!({"tool":tool,"start":bad_price,"points":[point]}),
            json!({"tool":tool,"start":start,"points":[point,bad_price]}),
            json!({"tool":tool,"start":start,"points":[bad_time,point]}),
            json!({"tool":tool,"start":start,"points":[point],"end":point}),
            json!({"tool":tool,"start":start,"points":[point],"third":point}),
            json!({"tool":tool,"start":start,"points":[point],"extra":true}),
        ] {
            check(invalid, false);
        }
    }
}

#[test]
fn text_annotations_require_one_anchor_and_canonical_multiline_text() {
    let anchor = json!({"time":1000,"price":2540.13});
    let snapshot = |drawing: Value| {
        json!({"version":2,"markets":[{"source":"okx","productId":"ETH-USDT",
            "updatedAt":1000,"drawings":[drawing]}]})
        .to_string()
    };
    let note = |text: &str| json!({"tool":"text","start":anchor,"text":text});
    for text in ["支撑位\n等待确认", &"📈".repeat(500)] {
        for transfer in [Transfer::Pull, Transfer::Push] {
            assert!(validate_snapshot(&snapshot(note(text)), transfer).is_ok());
        }
    }
    for drawing in [
        note(""),
        note(" \n"),
        note("x\r\ny"),
        note("x\u{2028}y"),
        note("x\0y"),
        note("\u{feff}x"),
        note(&"📈".repeat(501)),
        json!({"tool":"text","start":anchor}),
        json!({"tool":"text","start":anchor,"text":42}),
        json!({"tool":"text","start":anchor,"end":anchor,"text":"x"}),
        json!({"tool":"horizontal","start":anchor,"text":"x"}),
    ] {
        let content = snapshot(drawing);
        for transfer in [Transfer::Pull, Transfer::Push] {
            assert!(validate_snapshot(&content, transfer).is_err(), "{content}");
        }
    }
}

#[test]
fn cash_drawings_require_the_exact_provider_and_product() {
    for id in ["DJIA-INDEX", "DIA-ETF"] {
        assert!(valid_market("eastmoney", id, &[]));
        assert!(!valid_market("okx", id, &[]));
    }
    assert!(!valid_market("eastmoney", "DIA-USD", &[]));
}

#[test]
fn forex_drawings_use_distinct_cfd_identifiers() {
    assert!(valid_market("bitget", "USD-CNH-CFD", &[]));
    assert!(!valid_market("bitget", "EUR-USD", &[]));
    assert!(!valid_market("bitget", "USD-USD-CFD", &[]));
    assert!(!valid_market("bitget", "EUR-USDT-CFD", &[]));
    assert!(!valid_market("coinbase", "EUR-USD-CFD", &[]));
}

#[test]
fn current_snapshots_require_timestamps_and_allow_deletions() {
    let mut market = legacy_sample()["markets"][0].clone();
    market["updatedAt"] = json!(0);
    let deleted =
        json!({"source":"okx", "productId":"BTC-USDT", "drawings":[], "updatedAt":MAX_TIMESTAMP});
    let valid = json!({"version":2,"markets":[market,deleted]});
    let content = valid.to_string();
    for transfer in [Transfer::Pull, Transfer::Push] {
        assert!(validate_snapshot(&content, transfer).is_ok());
    }
    let limit = MAX_CONTENT_BYTES;
    let padded = format!("{content}{}", " ".repeat(limit - content.len()));
    assert!(validate_snapshot(&padded, Transfer::Push).is_ok());
    let oversized = padded + " ";
    assert!(validate_snapshot(&oversized, Transfer::Pull).is_err());
    assert!(validate_snapshot(&oversized, Transfer::Push).is_err());

    let mut cases = Vec::new();
    let mut invalid = valid.clone();
    invalid["markets"][0]
        .as_object_mut()
        .unwrap()
        .remove("updatedAt");
    cases.push(invalid);
    for (pointer, bad) in [
        ("/version", json!(1)),
        ("/version", json!(3)),
        ("/markets/0/updatedAt", Value::Null),
        ("/markets/0/updatedAt", json!(-1)),
        ("/markets/0/updatedAt", json!(1.5)),
        ("/markets/0/updatedAt", json!("123")),
        ("/markets/0/updatedAt", json!(MAX_TIMESTAMP + 1)),
        ("/markets/1/productId", json!("ETH-USDT")),
        ("/markets/1/source", json!("not-an-exchange")),
        ("/markets/0/drawings/0/start/price", json!(-1)),
    ] {
        let mut invalid = valid.clone();
        *invalid.pointer_mut(pointer).unwrap() = bad;
        cases.push(invalid);
    }
    let mut invalid = valid.clone();
    invalid["conflicts"] = json!([]);
    cases.push(invalid);
    let mut invalid = valid;
    invalid["markets"][0]["other"] = json!(false);
    cases.push(invalid);
    for case in cases {
        for transfer in [Transfer::Pull, Transfer::Push] {
            assert!(
                validate_snapshot(&case.to_string(), transfer).is_err(),
                "{case}"
            );
        }
    }
}
