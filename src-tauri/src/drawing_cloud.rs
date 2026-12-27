//! Native authorization and orchestration of opt-in drawing synchronization.

mod config;

use std::path::PathBuf;

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{
    drawing_github,
    drawing_snapshot::{validate_snapshot, Transfer},
    MAIN_WINDOW_LABEL, SETTINGS_WINDOW_LABEL,
};
use config::{bound_repo, change_config, read_config, SyncConfig, CONFIG_ERROR};

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|base| base.join("drawing-sync.json"))
        .map_err(|_| CONFIG_ERROR.into())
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
