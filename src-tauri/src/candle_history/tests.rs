use super::{
    model::{Candle, Range},
    store::{import, open, progress, read, write, ImportBatch, Progress},
};
use rusqlite::Connection;
use std::{
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const SERIES: &str = r#"["coinbase","BTC-USD","BTC-USD","1h"]"#;
const FOREX: &str = r#"["bitget","EURUSD","EUR-USD-CFD","1h"]"#;
const HOUR: i64 = 3_600_000;
const NOW: i64 = 3_000 * HOUR;

fn memory() -> Connection {
    open(Path::new(":memory:")).unwrap()
}

fn page(first: i64, end: i64) -> Range {
    Range {
        series: SERIES.into(),
        next_before: first * HOUR,
        before: end * HOUR,
        saved_at: NOW,
        candles: (first..end)
            .map(|hour| Candle {
                open_time: hour * HOUR,
                open: 10.0,
                high: 12.0,
                low: 9.0,
                close: 11.0,
                volume: Some(hour as f64),
            })
            .collect(),
    }
}

fn cached(db: &mut Connection, before: i64) -> Option<Range> {
    read(db, SERIES.into(), before * HOUR, NOW).unwrap()
}

fn checkpoint(end: i64, complete: bool) -> Progress {
    Progress {
        after: Some((SERIES.into(), end * HOUR)),
        complete,
    }
}

fn batch(previous: Option<i64>, end: i64, complete: bool, ranges: Vec<Range>) -> ImportBatch {
    ImportBatch {
        previous: previous.map(|hour| (SERIES.into(), hour * HOUR)),
        after: Some((SERIES.into(), end * HOUR)),
        complete,
        ranges,
    }
}

#[test]
fn old_okx_swap_bars_and_coverage_are_isolated_until_refetched() {
    for series in [
        r#"["okx","BTC-USDT-SWAP","BTC-USDT-CRYPTO-PERP","1h"]"#,
        r#"["okx","AMD-USDT-SWAP","AMD-USDT-PERP","1h"]"#,
        r#"["okx","XAU-USDT-SWAP","XAU-USDT-COMMODITY-PERP","1h"]"#,
        r#"["okx","EURUSD-USDT-SWAP","EURUSD-USDT-FOREX-PERP","1h"]"#,
        r#"["okx","US10Y-USDT-SWAP","US10Y-USDT-BOND-PERP","1h"]"#,
    ] {
        let mut db = memory();
        let mut old = page(1, 8);
        old.series = series.into();
        write(&mut db, &old, NOW).unwrap();
        // Recreate an earlier installation's unversioned cache.
        db.execute("UPDATE series SET identity=?1", [series])
            .unwrap();
        assert_eq!(read(&mut db, series.into(), old.before, NOW).unwrap(), None);

        let mut fresh = page(4, 8);
        fresh.series = series.into();
        fresh.candles[0].volume = Some(0.25);
        write(&mut db, &fresh, NOW).unwrap();
        assert_eq!(
            read(&mut db, series.into(), fresh.next_before, NOW).unwrap(),
            None
        );
        assert_eq!(
            read(&mut db, series.into(), fresh.before, NOW).unwrap(),
            Some(fresh)
        );
        let count: i64 = db
            .query_row("SELECT COUNT(*) FROM series", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 2);
    }
}

#[test]
fn legacy_okx_contracts_advance_migration_without_polluting_base_quantities() {
    let mut db = memory();
    let mut old = page(1, 4);
    old.series = r#"["okx","BTC-USDT-SWAP","BTC-USDT-CRYPTO-PERP","1h"]"#.into();
    let mut spot = page(1, 4);
    spot.series = r#"["okx","BTC-USDT","BTC-USDT","1h"]"#.into();
    let key = Some((old.series.clone(), old.before));
    let mixed = ImportBatch {
        previous: None,
        after: key.clone(),
        ranges: vec![page(1, 4), spot.clone(), old.clone()],
        complete: true,
    };
    let result = import(&mut db, mixed, NOW).unwrap();
    assert!(result.complete);
    assert_eq!(result.after, key);
    assert_eq!(read(&mut db, old.series, old.before, NOW).unwrap(), None);
    assert_eq!(
        read(&mut db, spot.series.clone(), spot.before, NOW).unwrap(),
        Some(spot)
    );
    assert_eq!(cached(&mut db, 4), Some(page(1, 4)));
}

#[test]
fn merges_adjacent_and_overlapping_ranges_in_both_directions() {
    let mut db = memory();
    for range in [page(7, 10), page(2, 4), page(4, 7), page(3, 6), page(1, 3)] {
        write(&mut db, &range, NOW).unwrap();
    }
    assert_eq!(cached(&mut db, 10), Some(page(1, 10)));
    assert_eq!(cached(&mut db, 5), Some(page(1, 5)));
    assert_eq!(cached(&mut db, 1), None);
    assert_eq!(cached(&mut db, 11), None);
}

#[test]
fn only_verified_coverage_can_bridge_a_session_gap() {
    let mut db = memory();
    write(&mut db, &page(1, 4), NOW).unwrap();
    write(&mut db, &page(52, 54), NOW).unwrap();
    let mut other_market = page(4, 52);
    other_market.series = FOREX.into();
    for candle in &mut other_market.candles {
        candle.volume = None;
    }
    write(&mut db, &other_market, NOW).unwrap();
    assert_eq!(
        read(&mut db, FOREX.into(), 52 * HOUR, NOW).unwrap(),
        Some(other_market)
    );
    assert_eq!(cached(&mut db, 54), Some(page(52, 54)));
    assert_eq!(cached(&mut db, 52), None);
    assert_eq!(cached(&mut db, 10), None);
    assert_eq!(cached(&mut db, 4), Some(page(1, 4)));

    // A successful query covering the holiday supplied one real bar and no fillers.
    let mut sparse = page(4, 5);
    sparse.before = 52 * HOUR;
    write(&mut db, &sparse, NOW).unwrap();
    let mut expected = page(1, 5);
    expected.before = 10 * HOUR;
    assert_eq!(cached(&mut db, 10), Some(expected.clone()));
    expected.before = 54 * HOUR;
    expected.candles.extend(page(52, 54).candles);
    assert_eq!(cached(&mut db, 54), Some(expected));
}

#[test]
fn limits_each_page_without_losing_older_bars() {
    let mut db = memory();
    for range in [page(1004, 2004), page(4, 1004), page(1, 4)] {
        write(&mut db, &range, NOW).unwrap();
    }
    let mut cursor = 2004;
    for expected in [page(1004, 2004), page(4, 1004), page(1, 4)] {
        let result = cached(&mut db, cursor).unwrap();
        assert_eq!(result, expected);
        cursor = result.next_before / HOUR;
    }
    assert_eq!(cached(&mut db, cursor), None);
}

#[test]
fn legacy_import_fills_holes_without_overwriting_fresher_or_equal_live_data() {
    let mut db = memory();
    write(&mut db, &page(2, 4), NOW).unwrap();
    let mut old = page(1, 5);
    old.saved_at -= 1;
    for candle in &mut old.candles {
        candle.close = 10.25;
    }
    import(&mut db, batch(None, 5, false, vec![old]), NOW).unwrap();
    let mut expected = page(1, 5);
    expected.candles[0].close = 10.25;
    expected.candles[3].close = 10.25;
    assert_eq!(cached(&mut db, 5), Some(expected));

    let mut same_time = page(1, 6);
    same_time.candles[1].close = 9.5;
    let next = batch(Some(5), 6, true, vec![same_time.clone()]);
    import(&mut db, next, NOW).unwrap();
    assert_eq!(cached(&mut db, 6), Some(page(1, 6)));
    write(&mut db, &same_time, NOW).unwrap();
    assert_eq!(cached(&mut db, 6), Some(same_time));
}

#[test]
fn failed_checkpoint_rolls_back_candles_and_coverage_before_retry() {
    let mut db = memory();
    let initial = batch(None, 3, false, vec![page(1, 3)]);
    import(&mut db, initial, NOW).unwrap();
    db.execute_batch(
        "CREATE TEMP TRIGGER fail_checkpoint BEFORE UPDATE ON legacy_v1
         BEGIN SELECT RAISE(ABORT, 'test checkpoint failure'); END;",
    )
    .unwrap();
    let next = || batch(Some(3), 9, false, vec![page(3, 5), page(5, 9)]);
    assert!(import(&mut db, next(), NOW).is_err());
    assert_eq!(progress(&db).unwrap(), checkpoint(3, false));
    assert_eq!(cached(&mut db, 3), Some(page(1, 3)));
    assert_eq!(cached(&mut db, 9), None);
    let count: i64 = db
        .query_row("SELECT COUNT(*) FROM bars", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 2);

    db.execute_batch("DROP TRIGGER fail_checkpoint").unwrap();
    assert_eq!(import(&mut db, next(), NOW).unwrap(), checkpoint(9, false));
    assert_eq!(cached(&mut db, 9), Some(page(1, 9)));
    assert_eq!(import(&mut db, next(), NOW).unwrap(), checkpoint(9, false));
}

#[test]
fn invalid_records_do_not_block_migration_or_advance_reads() {
    let mut db = memory();
    let mut broken = page(3, 5);
    broken.candles[0].high = 1.0;
    assert!(write(&mut db, &broken, NOW).is_err());
    let mixed = batch(None, 5, false, vec![page(1, 3), broken]);
    assert_eq!(import(&mut db, mixed, NOW).unwrap(), checkpoint(5, false));
    assert_eq!(cached(&mut db, 3), Some(page(1, 3)));
    assert_eq!(cached(&mut db, 5), None);

    db.execute("UPDATE bars SET low=100.0", []).unwrap();
    assert_eq!(cached(&mut db, 3), None);
    assert_eq!(
        read(&mut db, SERIES.into(), 3 * HOUR + 1, NOW).unwrap(),
        None
    );
}

#[test]
fn rejects_oversized_or_stalled_batches_without_advancing_progress() {
    let mut db = memory();
    let too_many = batch(None, 7, false, (1..=5).map(|i| page(i, i + 1)).collect());
    assert!(import(&mut db, too_many, NOW).is_err());
    assert_eq!(progress(&db).unwrap().after, None);
    assert_eq!(cached(&mut db, 6), None);
    import(&mut db, batch(None, 3, false, vec![page(1, 3)]), NOW).unwrap();
    assert!(import(&mut db, batch(Some(3), 3, false, vec![]), NOW).is_err());
    assert!(import(&mut db, batch(Some(3), 1, true, vec![]), NOW).is_err());
    assert_eq!(progress(&db).unwrap(), checkpoint(3, false));
}

#[test]
fn reopens_at_the_committed_cursor_and_ignores_a_stale_writer() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .canonicalize()
        .unwrap();
    let artifacts = root.join("artifacts");
    fs::create_dir_all(&artifacts).unwrap();
    assert_eq!(artifacts.canonicalize().unwrap(), artifacts);
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = artifacts.join(format!(
        "history-test-{}-{nonce}.sqlite",
        std::process::id()
    ));
    fs::File::create_new(&path).unwrap();
    {
        let mut db = open(&path).unwrap();
        assert_eq!(
            progress(&db).unwrap(),
            Progress {
                after: None,
                complete: false
            }
        );
        import(&mut db, batch(None, 3, false, vec![page(1, 3)]), NOW).unwrap();
    }
    {
        let mut db = open(&path).unwrap();
        let mut other = open(&path).unwrap();
        assert_eq!(progress(&other).unwrap(), checkpoint(3, false));
        assert_eq!(cached(&mut db, 3), Some(page(1, 3)));
        import(&mut db, batch(Some(3), 6, false, vec![page(3, 6)]), NOW).unwrap();
        let stale = batch(Some(3), 8, true, vec![page(6, 8)]);
        assert_eq!(
            import(&mut other, stale, NOW).unwrap(),
            checkpoint(6, false)
        );
        assert_eq!(cached(&mut db, 8), None);
        import(&mut other, batch(Some(6), 6, true, vec![]), NOW).unwrap();
    }
    {
        let mut db = open(&path).unwrap();
        assert_eq!(progress(&db).unwrap(), checkpoint(6, true));
        let late = batch(Some(6), 8, false, vec![page(6, 8)]);
        assert_eq!(import(&mut db, late, NOW).unwrap(), checkpoint(6, true));
        assert_eq!(cached(&mut db, 6), Some(page(1, 6)));
        assert_eq!(cached(&mut db, 8), None);
    }
    fs::remove_file(path).unwrap();
}
