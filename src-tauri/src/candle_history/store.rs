//! Persistent closed candles. Coverage records are half-open verified time ranges,
//! separate from samples so an exchange closure is distinct from an unfetched gap.
use super::model::{valid_query, valid_range, Candle, Range};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, path::Path, time::Duration};

type Result<T> = rusqlite::Result<T>;
type Key = (String, i64);
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct Progress {
    pub(super) after: Option<Key>,
    pub(super) complete: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportBatch {
    pub(super) previous: Option<Key>,
    pub(super) after: Option<Key>,
    pub(super) complete: bool,
    pub(super) ranges: Vec<Range>,
}

pub(super) fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_millis(250))?;
    db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON;")?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version != 0 && version != 1 {
        return Err(rusqlite::Error::InvalidQuery);
    }
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
    if version == 0 {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS series (
                id INTEGER PRIMARY KEY, identity TEXT NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS bars (
                series_id INTEGER NOT NULL REFERENCES series(id),
                open_time INTEGER NOT NULL, open REAL NOT NULL, high REAL NOT NULL,
                low REAL NOT NULL, close REAL NOT NULL, volume REAL, saved_at INTEGER NOT NULL,
                PRIMARY KEY (series_id, open_time)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS coverage (
                series_id INTEGER NOT NULL REFERENCES series(id),
                first_open INTEGER NOT NULL, end_at INTEGER NOT NULL CHECK (end_at > first_open),
                PRIMARY KEY (series_id, first_open)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS legacy_v1 (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                series TEXT, boundary INTEGER, complete INTEGER NOT NULL
            );
            INSERT OR IGNORE INTO legacy_v1 VALUES (1, NULL, NULL, 0);
            PRAGMA user_version = 1;",
        )?;
        tx.commit()?;
    }
    Ok(db)
}

// Keep the four-part IPC key stable. A new SQLite identity isolates both bars
// and coverage from old contract counts, including pages imported before upgrade.
fn storage_identity(series: &str) -> Cow<'_, str> {
    match serde_json::from_str::<[&str; 4]>(series) {
        Ok(["okx", symbol, _, _]) if symbol.ends_with("-USDT-SWAP") => {
            Cow::Owned(format!("volCcy:v2:{series}"))
        }
        _ => Cow::Borrowed(series),
    }
}

fn save(tx: &Transaction<'_>, range: &Range, importing: bool) -> Result<()> {
    let identity = storage_identity(&range.series);
    // IndexedDB v1 only knows the original units. Advance the import cursor
    // past incompatible pages and let ordinary exchange requests refill them.
    if importing && identity != range.series {
        return Ok(());
    }
    tx.execute(
        "INSERT OR IGNORE INTO series(identity) VALUES (?1)",
        [identity.as_ref()],
    )?;
    let id: i64 = tx.query_row(
        "SELECT id FROM series WHERE identity=?1",
        [identity.as_ref()],
        |r| r.get(0),
    )?;
    let mut insert = tx.prepare_cached(
        "INSERT INTO bars(series_id,open_time,open,high,low,close,volume,saved_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
         ON CONFLICT(series_id,open_time) DO UPDATE SET
            open=excluded.open, high=excluded.high, low=excluded.low, close=excluded.close,
            volume=excluded.volume, saved_at=excluded.saved_at
         WHERE excluded.saved_at > bars.saved_at OR (?9 AND excluded.saved_at = bars.saved_at)",
    )?;
    for c in &range.candles {
        insert.execute(params![
            id,
            c.open_time,
            c.open,
            c.high,
            c.low,
            c.close,
            c.volume,
            range.saved_at,
            !importing
        ])?;
    }

    // Intervals are disjoint. Only the closest start at or before the new
    // interval can overlap it from the left. Never join across an unqueried gap.
    let left: Option<(i64, i64)> = tx
        .query_row(
            "SELECT first_open,end_at FROM coverage WHERE series_id=?1 AND first_open<=?2
         ORDER BY first_open DESC LIMIT 1",
            params![id, range.next_before],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let start = match left {
        Some((start, end)) if end >= range.next_before => start,
        _ => range.next_before,
    };
    let end: Option<i64> = tx.query_row(
        "SELECT MAX(end_at) FROM coverage WHERE series_id=?1 AND first_open BETWEEN ?2 AND ?3",
        params![id, start, range.before],
        |r| r.get(0),
    )?;
    tx.execute(
        "DELETE FROM coverage WHERE series_id=?1 AND first_open BETWEEN ?2 AND ?3",
        params![id, start, range.before],
    )?;
    tx.execute(
        "INSERT INTO coverage(series_id,first_open,end_at) VALUES (?1,?2,?3)",
        params![id, start, end.unwrap_or_default().max(range.before)],
    )?;
    Ok(())
}

pub(super) fn write(db: &mut Connection, range: &Range, now: i64) -> Result<()> {
    if !valid_range(range, now) {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    save(&tx, range, false)?;
    tx.commit()
}

pub(super) fn read(
    db: &mut Connection,
    series: String,
    before: i64,
    now: i64,
) -> Result<Option<Range>> {
    if !valid_query(&series, before, now) {
        return Ok(None);
    }
    let tx = db.transaction()?;
    let coverage: Option<(i64, i64, i64)> = tx
        .query_row(
            "SELECT series_id,first_open,end_at FROM coverage
         WHERE series_id=(SELECT id FROM series WHERE identity=?1) AND first_open<?2
         ORDER BY first_open DESC LIMIT 1",
            params![storage_identity(&series).as_ref(), before],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((id, start, end)) = coverage else {
        return Ok(None);
    };
    if end < before {
        return Ok(None);
    }
    let mut candles = Vec::new();
    let mut saved_at = 0_i64;
    {
        let mut stmt = tx.prepare_cached(
            "SELECT open_time,open,high,low,close,volume,saved_at FROM bars
             WHERE series_id=?1 AND open_time>=?2 AND open_time<?3
             ORDER BY open_time DESC LIMIT 1000",
        )?;
        let mut rows = stmt.query(params![id, start, before])?;
        while let Some(r) = rows.next()? {
            candles.push(Candle {
                open_time: r.get(0)?,
                open: r.get(1)?,
                high: r.get(2)?,
                low: r.get(3)?,
                close: r.get(4)?,
                volume: r.get(5)?,
            });
            saved_at = saved_at.max(r.get(6)?);
        }
    }
    tx.commit()?;
    candles.reverse();
    let Some(first) = candles.first() else {
        return Ok(None);
    };
    let range = Range {
        series,
        before,
        next_before: first.open_time,
        saved_at,
        candles,
    };
    Ok(valid_range(&range, now).then_some(range))
}

pub(super) fn progress(db: &Connection) -> Result<Progress> {
    db.query_row(
        "SELECT series,boundary,complete FROM legacy_v1 WHERE singleton=1",
        [],
        |row| {
            let series: Option<String> = row.get(0)?;
            let boundary: Option<i64> = row.get(1)?;
            Ok(Progress {
                after: series.zip(boundary),
                complete: row.get(2)?,
            })
        },
    )
}

/// One durable cursor per database. A stale retry gets the committed cursor,
/// even if the WebView disappeared while its previous command was running.
pub(super) fn import(db: &mut Connection, batch: ImportBatch, now: i64) -> Result<Progress> {
    if batch.ranges.len() > 4
        || batch.after.as_ref().is_some_and(|(s, n)| {
            s.len() > 512 || !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(n)
        })
    {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = progress(&tx)?;
    if current.complete || batch.previous != current.after {
        return Ok(current);
    }
    // IndexedDB compares string keys as UTF-16, followed by the numeric boundary.
    let advances = match (&current.after, &batch.after) {
        (None, Some(_)) => true,
        (Some((a, x)), Some((b, y))) => a
            .encode_utf16()
            .cmp(b.encode_utf16())
            .then(x.cmp(y))
            .is_lt(),
        _ => false,
    };
    if !(advances || (batch.complete && batch.after == current.after && batch.ranges.is_empty())) {
        return Err(rusqlite::Error::InvalidQuery);
    }
    for range in batch.ranges {
        if valid_range(&range, now) {
            save(&tx, &range, true)?;
        }
    }
    let key = batch.after.as_ref();
    tx.execute(
        "UPDATE legacy_v1 SET series=?1,boundary=?2,complete=?3 WHERE singleton=1",
        params![key.map(|p| &p.0), key.map(|p| p.1), batch.complete],
    )?;
    tx.commit()?;
    Ok(Progress {
        after: batch.after,
        complete: batch.complete,
    })
}
