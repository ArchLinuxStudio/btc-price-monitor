use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{atomic_file, drawing_github, MAIN_WINDOW_LABEL, SETTINGS_WINDOW_LABEL};

const CONFIG_ERROR: &str = "无法读写本机画线同步设置";
const INVALID_DOCUMENT: &str = "画线备份内容无效或过大，已保留现有数据";
const MAX_TIMESTAMP: u64 = 8_640_000_000_000_000;

#[derive(Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncConfig {
    enabled: bool,
    repo_id: Option<String>,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|base| base.join("drawing-sync.json"))
        .map_err(|_| CONFIG_ERROR.into())
}

fn read_config(path: &Path) -> Result<SyncConfig, String> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(SyncConfig::default()),
        Err(_) => return Err(CONFIG_ERROR.into()),
    };
    let mut bytes = Vec::new();
    file.take(1025)
        .read_to_end(&mut bytes)
        .map_err(|_| CONFIG_ERROR)?;
    let config: SyncConfig = serde_json::from_slice(&bytes).map_err(|_| CONFIG_ERROR)?;
    let valid_id = |s: &str| {
        s.parse::<u64>()
            .is_ok_and(|id| id != 0 && id.to_string() == s)
    };
    if bytes.len() > 1024
        || config.repo_id.as_deref().is_some_and(|s| !valid_id(s))
        || (config.enabled && config.repo_id.is_none())
    {
        return Err(CONFIG_ERROR.into());
    }
    Ok(config)
}

// A separate lock file keeps the lock valid when the preference file is atomically
// replaced. It also serializes opt-out with a pending upload from another app instance.
fn exclusive(path: &Path) -> Result<File, String> {
    fs::create_dir_all(path.parent().ok_or(CONFIG_ERROR)?).map_err(|_| CONFIG_ERROR)?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path.with_extension("lock"))
        .map_err(|_| CONFIG_ERROR)?;
    lock.lock().map_err(|_| CONFIG_ERROR)?;
    Ok(lock)
}

fn change_config(
    path: &Path,
    enabled: bool,
    enable_repo: impl FnOnce(Option<&str>) -> Result<String, String>,
) -> Result<SyncConfig, String> {
    let _lock = exclusive(path)?;
    let mut config = read_config(path)?;
    if enabled {
        let id = enable_repo(config.repo_id.as_deref())?;
        if config.repo_id.as_ref().is_some_and(|bound| bound != &id) {
            return Err("已绑定的私有仓库与当前 GitHub 登录不符".into());
        }
        config.repo_id = Some(id);
    }
    config.enabled = enabled;
    let bytes = serde_json::to_vec(&config).map_err(|_| CONFIG_ERROR)?;
    atomic_file::replace(path, &bytes).map_err(|_| CONFIG_ERROR)?;
    Ok(config)
}

fn bound_repo(path: &Path, expected: &str) -> Result<File, String> {
    let lock = exclusive(path)?;
    let config = read_config(path)?;
    if !config.enabled || config.repo_id.as_deref() != Some(expected) {
        return Err("画线同步已停用或私有仓库已改变".into());
    }
    Ok(lock)
}

#[derive(Clone, Copy)]
enum Access {
    ReadConfig,
    Configure,
    Sync,
}

fn authorize(caller: &str, access: Access) -> Result<(), String> {
    let allowed = match access {
        Access::ReadConfig => caller == MAIN_WINDOW_LABEL || caller == SETTINGS_WINDOW_LABEL,
        Access::Configure => caller == SETTINGS_WINDOW_LABEL,
        Access::Sync => caller == MAIN_WINDOW_LABEL,
    };
    if allowed {
        Ok(())
    } else {
        Err("当前窗口无权操作画线同步".into())
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "画线同步任务中断")?
}

#[tauri::command]
pub async fn get_drawing_sync_config(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<SyncConfig, String> {
    authorize(window.label(), Access::ReadConfig)?;
    let path = config_path(&app)?;
    blocking(move || read_config(&path)).await
}

#[tauri::command]
pub async fn set_drawing_sync_enabled(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<SyncConfig, String> {
    authorize(window.label(), Access::Configure)?;
    let path = config_path(&app)?;
    blocking(move || change_config(&path, enabled, drawing_github::enable_repo)).await
}

#[tauri::command]
pub async fn pull_drawing_cloud(
    app: AppHandle,
    window: WebviewWindow,
    repo_id: String,
) -> Result<drawing_github::RemoteSnapshot, String> {
    authorize(window.label(), Access::Sync)?;
    let path = config_path(&app)?;
    blocking(move || {
        let _lock = bound_repo(&path, &repo_id)?;
        let snapshot = drawing_github::pull(&repo_id)?;
        if let Some(content) = &snapshot.content {
            validate_snapshot(content, Transfer::Pull)?;
        }
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub async fn push_drawing_cloud(
    app: AppHandle,
    window: WebviewWindow,
    repo_id: String,
    revision: Option<String>,
    content: String,
) -> Result<String, String> {
    authorize(window.label(), Access::Sync)?;
    let path = config_path(&app)?;
    blocking(move || {
        validate_snapshot(&content, Transfer::Push)?;
        let _lock = bound_repo(&path, &repo_id)?;
        drawing_github::push(&repo_id, revision.as_deref(), &content)
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Anchor {
    time: u64,
    price: f64,
}

impl Anchor {
    fn valid(&self) -> bool {
        self.time <= MAX_TIMESTAMP && self.price.is_finite() && self.price >= 0.0
    }
}

#[derive(Deserialize)]
#[serde(tag = "tool", deny_unknown_fields)]
enum Drawing {
    #[serde(rename = "horizontal", alias = "vertical", alias = "horizontal-ray")]
    Single { start: Anchor },
    #[serde(rename = "text")]
    Text { start: Anchor, text: String },
    #[serde(
        rename = "trend",
        alias = "rectangle",
        alias = "fibonacci",
        alias = "extended",
        alias = "ray",
        alias = "range"
    )]
    Double { start: Anchor, end: Anchor },
    #[serde(rename = "channel")]
    Channel {
        start: Anchor,
        end: Anchor,
        third: Anchor,
    },
}

impl Drawing {
    fn valid(&self) -> bool {
        match self {
            Self::Single { start } => start.valid(),
            Self::Text { start, text } => {
                // Match normalizeDrawingText: count Unicode scalars, allow LF
                // within a note and trim ECMAScript whitespace (including BOM).
                start.valid()
                    && !text.is_empty()
                    && text.chars().count() <= 500
                    && text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') == text
                    && text.chars().all(|c| {
                        c == '\n' || (!c.is_control() && c != '\u{2028}' && c != '\u{2029}')
                    })
            }
            Self::Double { start, end } => start.valid() && end.valid(),
            Self::Channel { start, end, third } => start.valid() && end.valid() && third.valid(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Market {
    source: String,
    product_id: String,
    drawings: Vec<Drawing>,
    updated_at: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LegacyMarket {
    source: String,
    product_id: String,
    drawings: Vec<Drawing>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Conflict {
    id: String,
    created_at: u64,
    source: String,
    product_id: String,
    drawings: Vec<Drawing>,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Snapshot {
    Current {
        version: u8,
        markets: Vec<Market>,
    },
    Legacy {
        version: u8,
        markets: Vec<LegacyMarket>,
        conflicts: Vec<Conflict>,
    },
}

enum Transfer {
    Pull,
    Push,
}

fn valid_market(source: &str, product: &str, drawings: &[Drawing]) -> bool {
    if source == "bitget" {
        let currency = |code: &str| code.len() == 3 && code.bytes().all(|b| b.is_ascii_uppercase());
        return product
            .strip_suffix("-CFD")
            .and_then(|pair| pair.split_once('-'))
            .is_some_and(|(base, quote)| base != quote && currency(base) && currency(quote))
            && drawings.iter().all(Drawing::valid);
    }
    let alnum = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit();
    matches!(source, "coinbase" | "bybit" | "gate" | "okx")
        && !product.ends_with("-CFD")
        && product.len() <= 128
        && product.bytes().next().is_some_and(alnum)
        && product
            .bytes()
            .all(|b| alnum(b) || matches!(b, b'.' | b'_' | b'-'))
        && drawings.iter().all(Drawing::valid)
}

fn valid_conflict_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, b)| match index {
            8 | 13 | 18 | 23 => b == b'-',
            14 => b == b'4',
            19 => matches!(b, b'8' | b'9' | b'a' | b'b'),
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        })
}

fn validate_snapshot(content: &str, transfer: Transfer) -> Result<(), String> {
    if content.len() > drawing_github::MAX_CONTENT_BYTES {
        return Err(INVALID_DOCUMENT.into());
    }
    let snapshot: Snapshot = serde_json::from_str(content).map_err(|_| INVALID_DOCUMENT)?;
    let mut seen = HashSet::new();
    let valid = match &snapshot {
        Snapshot::Current {
            version: 2,
            markets,
        } => markets.iter().all(|m| {
            // Zero preserves an unknown legacy edit time. An empty list records deletion.
            m.updated_at <= MAX_TIMESTAMP
                && seen.insert((&m.source, &m.product_id))
                && valid_market(&m.source, &m.product_id, &m.drawings)
        }),
        Snapshot::Legacy {
            version: 1,
            markets,
            conflicts,
        } if matches!(transfer, Transfer::Pull) => {
            let mut ids = HashSet::new();
            markets.iter().all(|m| {
                seen.insert((&m.source, &m.product_id))
                    && valid_market(&m.source, &m.product_id, &m.drawings)
            }) && conflicts.iter().all(|c| {
                valid_conflict_id(&c.id)
                    && ids.insert(&c.id)
                    && c.created_at <= MAX_TIMESTAMP
                    && valid_market(&c.source, &c.product_id, &c.drawings)
            })
        }
        _ => false,
    };
    valid.then_some(()).ok_or_else(|| INVALID_DOCUMENT.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn drawing_cloud_access_is_scoped_by_window() {
        for (window, read, configure, sync) in [
            ("main", true, false, true),
            ("settings", true, true, false),
            ("chart", false, false, false),
            ("about", false, false, false),
        ] {
            assert_eq!(authorize(window, Access::ReadConfig).is_ok(), read);
            assert_eq!(authorize(window, Access::Configure).is_ok(), configure);
            assert_eq!(authorize(window, Access::Sync).is_ok(), sync);
        }
    }

    #[test]
    fn config_is_opt_in_durable_and_bound_to_one_repository() {
        let dir = std::env::temp_dir().join(format!(
            "cryptotop-sync-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = dir.join("drawing-sync.json");
        assert_eq!(read_config(&path).unwrap(), SyncConfig::default());
        assert!(!dir.exists());
        assert!(bound_repo(&path, "123").is_err());
        assert!(change_config(&path, true, |_| Err("offline".into())).is_err());
        assert_eq!(read_config(&path).unwrap(), SyncConfig::default());
        let config = change_config(&path, true, |bound| {
            assert!(bound.is_none());
            Ok("123".into())
        })
        .unwrap();
        assert!(config.enabled);
        assert_eq!(read_config(&path).unwrap(), config);
        assert!(bound_repo(&path, "456").is_err());
        let guard = bound_repo(&path, "123").unwrap();
        let other = File::open(path.with_extension("lock")).unwrap();
        assert!(other.try_lock().is_err());
        drop(guard);
        assert!(other.try_lock().is_ok());
        drop(other);
        let disabled =
            change_config(&path, false, |_| panic!("disabling sync contacted GitHub")).unwrap();
        assert!(!disabled.enabled);
        assert_eq!(disabled.repo_id.as_deref(), Some("123"));
        assert!(bound_repo(&path, "123").is_err());
        assert!(change_config(&path, true, |bound| {
            assert_eq!(bound, Some("123"));
            Ok("456".into())
        })
        .is_err());
        assert_eq!(read_config(&path).unwrap(), disabled);
        fs::write(&path, br#"{"enabled":true,"repoId":"not-an-id"}"#).unwrap();
        assert!(read_config(&path).is_err());
        assert!(change_config(&path, true, |_| panic!("corrupt config rebound")).is_err());
        fs::remove_file(&path).unwrap();
        fs::remove_file(path.with_extension("lock")).unwrap();
        fs::remove_dir(dir).unwrap();
    }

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
        let deleted = json!({"source":"okx", "productId":"BTC-USDT", "drawings":[], "updatedAt":MAX_TIMESTAMP});
        let valid = json!({"version":2,"markets":[market,deleted]});
        let content = valid.to_string();
        for transfer in [Transfer::Pull, Transfer::Push] {
            assert!(validate_snapshot(&content, transfer).is_ok());
        }
        let limit = drawing_github::MAX_CONTENT_BYTES;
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
}
