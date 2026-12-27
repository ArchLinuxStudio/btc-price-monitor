//! Atomic sync preferences and the local lock protecting repository binding.

use std::{
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read},
    path::Path,
};

use serde::{Deserialize, Serialize};

use crate::atomic_file;

pub(super) const CONFIG_ERROR: &str = "无法读写本机画线同步设置";

#[derive(Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncConfig {
    enabled: bool,
    repo_id: Option<String>,
}

pub(super) fn read_config(path: &Path) -> Result<SyncConfig, String> {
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

pub(super) fn change_config(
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

pub(super) fn bound_repo(path: &Path, expected: &str) -> Result<File, String> {
    let lock = exclusive(path)?;
    let config = read_config(path)?;
    if !config.enabled || config.repo_id.as_deref() != Some(expected) {
        return Err("画线同步已停用或私有仓库已改变".into());
    }
    Ok(lock)
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
