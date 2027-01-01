//! User-initiated, reversible NVIDIA settings for detected games. This module
//! never runs during monitor startup, tray restoration or topmost maintenance.
mod detect;
mod nvidia;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};
use tauri::{Manager, WebviewWindow};

const CHANGED: &str = "游戏或驱动设置已更改，请重新检测后再确认。";
const RECORD_ERROR: &str = "无法读取游戏原设置记录。为保护原值，已暂停更改。";
const VERIFY_ERROR: &str = "无法核实驱动是否已保存。原设置记录已保留，请重新检测。";

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Auto,
    Native,
    Layered,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Profile {
    exe: String,
    name: String,
    apps: Vec<String>,
    effective: Mode,
    // None means inherited or driver-predefined, distinct from explicit Auto.
    original: Option<Mode>,
}

fn valid_exe(exe: &str) -> bool {
    exe.len() > 4
        && exe.len() <= 1024
        && exe.to_ascii_lowercase().ends_with(".exe")
        && !exe.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
        && !exe.chars().any(char::is_control)
}

impl Profile {
    fn same_target(&self, other: &Self) -> bool {
        self.name == other.name && self.exe == other.exe && self.apps == other.apps
    }

    fn valid(&self) -> bool {
        !self.name.trim().is_empty()
            && self.name.len() <= 8192
            && !self.name.chars().any(char::is_control)
            && self.apps.contains(&self.exe)
            && self.apps.len() <= 64
            && self.apps.iter().all(|exe| valid_exe(exe))
            && self.original.is_none_or(|mode| mode == self.effective)
    }
}

trait Driver {
    fn read(&self, exe: &str) -> Result<Option<Profile>, String>;
    fn write(&self, expected: &Profile, value: Option<Mode>) -> Result<(), String>;
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Enable,
    Restore,
    Forget,
}

#[derive(Clone, Serialize)]
struct Game {
    id: String,
    name: String,
    exe: String,
    apps: Vec<String>,
    running: bool,
    mode: &'static str,
    original: Option<Mode>,
    action: Option<Action>,
    note: Option<String>,
    #[serde(skip)]
    current: Option<Profile>,
    #[serde(skip)]
    saved: Option<Profile>,
}

#[derive(Serialize)]
pub struct Snapshot {
    games: Vec<Game>,
    message: Option<String>,
}

// An IPC write must match an entry and its offered action from the last scan.
// Never accept a profile name, path, process ID or raw driver value from JS.
static LAST_SCAN: Mutex<Vec<Game>> = Mutex::new(Vec::new());

fn describe(
    exe: &str,
    running: &[String],
    saved: Option<&Profile>,
    result: Result<Option<Profile>, String>,
) -> Game {
    let (current, error) = match result {
        Ok(Some(p)) if p.valid() && p.exe == exe => (Some(p), None),
        Ok(None) => (None, None),
        Err(reason) => (None, Some(reason)),
        _ => (None, Some("未能安全识别游戏配置。".to_owned())),
    };
    let profile = saved.or(current.as_ref());
    let apps = profile.map_or_else(|| vec![exe.to_owned()], |p| p.apps.clone());
    let active = apps.iter().any(|app| running.contains(app));
    let (action, note) = match (saved, &current, error) {
        (_, _, Some(err)) => (None, Some(err)),
        (Some(old), Some(p), _) if old.same_target(p) && p.original == Some(Mode::Layered) => (
            Some(Action::Restore),
            Some("已启用兼容模式。遇到闪烁、撕裂或卡顿时可恢复原设置。".into()),
        ),
        (Some(_), _, _) => (
            Some(Action::Forget),
            Some("配置已在外部改变或移除。不会覆盖当前设置，可清除本机记录。".into()),
        ),
        (None, None, _) => (
            None,
            Some("未找到独立的 NVIDIA 游戏配置。可在 NVIDIA 控制面板添加游戏后重新检测。".into()),
        ),
        (None, Some(p), _) if p.effective == Mode::Layered => (
            None,
            Some("已使用 DXGI 分层。此设置由其他程序管理，未保存原值。".into()),
        ),
        (None, Some(_), _) if active => (Some(Action::Enable), None),
        _ => (None, None),
    };
    let mode = match current.as_ref().map(|p| p.effective) {
        Some(Mode::Auto) => "auto",
        Some(Mode::Native) => "native",
        Some(Mode::Layered) => "layered",
        None => "unknown",
    };
    Game {
        id: format!("{:032x}", rand::random::<u128>()),
        name: profile.map_or_else(
            || exe.trim_end_matches(".exe").to_owned(),
            |p| p.name.clone(),
        ),
        exe: exe.into(),
        apps,
        running: active,
        mode,
        original: saved.map(|s| s.effective),
        action,
        note,
        current,
        saved: saved.cloned(),
    }
}

fn scan(driver: &impl Driver, running: &[String], saved: &[Profile]) -> Vec<Game> {
    let mut games: Vec<_> = saved
        .iter()
        .map(|p| describe(&p.exe, running, Some(p), driver.read(&p.exe)))
        .collect();
    for exe in running {
        if games.iter().any(|game| game.apps.contains(exe)) {
            continue;
        }
        games.push(describe(exe, running, None, driver.read(exe)));
    }
    games.sort_by_key(|g| (!g.running, g.action.is_none(), g.name.clone()));
    games
}

fn read_records(path: &Path) -> Result<Vec<Profile>, String> {
    let data = match fs::read(path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(RECORD_ERROR.into()),
    };
    let records: Vec<Profile> = serde_json::from_slice(&data).map_err(|_| RECORD_ERROR)?;
    let mut names = std::collections::HashSet::new();
    for p in &records {
        if !p.valid() || p.effective == Mode::Layered || !names.insert(&p.name) {
            return Err(RECORD_ERROR.into());
        }
    }
    Ok(records)
}

fn write_records(path: &Path, records: &[Profile]) -> Result<(), String> {
    let bytes = serde_json::to_vec(records).map_err(|_| RECORD_ERROR)?;
    crate::atomic_file::replace(path, &bytes)
        .map_err(|_| "无法保存本机游戏记录，请检查存储权限。".into())
}

fn apply<D: Driver>(
    path: &Path,
    game: &Game,
    action: Action,
    running: &[String],
    open: impl Fn() -> Result<D, String>,
) -> Result<String, String> {
    if game.action != Some(action) {
        return Err(CHANGED.into());
    }
    // Also serialize against a second copy of the app updating the same file.
    fs::create_dir_all(path.parent().ok_or(RECORD_ERROR)?).map_err(|_| RECORD_ERROR)?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path.with_extension("lock"))
        .map_err(|_| RECORD_ERROR)?;
    lock.try_lock()
        .map_err(|_| "另一窗口正在更新游戏设置，请稍后重试。")?;
    let mut records = read_records(path)?;
    let record = records.iter().find(|p| p.exe == game.exe);
    if record != game.saved.as_ref() {
        return Err(CHANGED.into());
    }
    let driver = open()?;
    let current = driver.read(&game.exe)?;
    if current != game.current {
        return Err(CHANGED.into());
    }
    if action == Action::Forget {
        records.retain(|p| p.exe != game.exe);
        write_records(path, &records)?;
        return Ok("记录已清除，显卡设置未改变。".into());
    }
    let current = current.ok_or(CHANGED)?;
    let target = match action {
        Action::Enable => {
            if !running.contains(&game.exe)
                || records.iter().any(|p| {
                    p.name == current.name || p.apps.iter().any(|exe| current.apps.contains(exe))
                })
            {
                return Err(CHANGED.into());
            }
            // Commit the original BEFORE asking the driver to persist anything.
            // An interrupted or failed operation must leave a recoverable record.
            records.push(current.clone());
            write_records(path, &records)?;
            Some(Mode::Layered)
        }
        Action::Restore => record.ok_or(CHANGED)?.original,
        Action::Forget => unreachable!(),
    };
    driver.write(&current, target)?;
    drop(driver);
    // Verify from a fresh DRS session, independent of staged values.
    let after = open()
        .and_then(|d| d.read(&game.exe))
        .map_err(|_| VERIFY_ERROR)?
        .ok_or(VERIFY_ERROR)?;
    if !after.same_target(&current) || after.original != target {
        return Err(VERIFY_ERROR.into());
    }
    if action == Action::Restore {
        records.retain(|p| p.exe != game.exe);
        write_records(path, &records)
            .map_err(|_| "已恢复驱动设置，重启游戏后生效。请重新检测并清除旧记录。")?;
        Ok("已恢复原设置，请重启游戏。".into())
    } else {
        Ok("已开启兼容模式，请重启游戏。若出现撕裂或卡顿，可恢复原设置。".into())
    }
}

fn consume(games: &mut Vec<Game>, id: &str, action: Action) -> Result<Game, String> {
    games
        .drain(..)
        .find(|g| g.id == id && g.action == Some(action))
        .ok_or_else(|| CHANGED.into())
}

fn run(path: PathBuf, change: Option<(String, Action)>) -> Result<Snapshot, String> {
    let mut last = LAST_SCAN.lock().map_err(|_| "游戏设置暂时不可用。")?;
    let running = detect::candidates()?;
    let message = if let Some((id, action)) = change {
        let game = consume(&mut last, &id, action)?;
        Some(apply(&path, &game, action, &running, nvidia::Nvidia::open)?)
    } else {
        None
    };
    last.clear();
    let records = read_records(&path)?;
    let driver = nvidia::Nvidia::open()?;
    let games = scan(&driver, &running, &records);
    last.clone_from(&games);
    Ok(Snapshot { games, message })
}

async fn request(
    window: WebviewWindow,
    change: Option<(String, Action)>,
) -> Result<Snapshot, String> {
    if window.label() != crate::SETTINGS_WINDOW_LABEL || !window.is_visible().unwrap_or(false) {
        return Err("请在设置窗口操作。".into());
    }
    let path = window
        .path()
        .app_local_data_dir()
        .map_err(|_| RECORD_ERROR)?
        .join("game-compat-v1.json");
    tauri::async_runtime::spawn_blocking(move || run(path, change))
        .await
        .map_err(|_| "游戏设置暂时不可用。")?
}

#[tauri::command]
pub async fn get_game_compatibility(window: WebviewWindow) -> Result<Snapshot, String> {
    request(window, None).await
}

#[tauri::command]
pub async fn set_game_compatibility(
    window: WebviewWindow,
    id: String,
    action: Action,
) -> Result<Snapshot, String> {
    request(window, Some((id, action))).await
}

#[cfg(test)]
mod tests;
