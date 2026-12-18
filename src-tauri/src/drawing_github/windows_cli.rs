//! The monitor is elevated. Custom paths are discovery inputs only. Never
//! execute from PATH, the working directory or a user-writable installation.
use super::{CLI_START_FAILED, MISSING_CLI, REQUEST_TIMEOUT};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::os::windows::{fs::MetadataExt, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
use winreg::RegKey;

const PREPARE: &str = include_str!("../../windows/prepare-github-cli.ps1");
const UNTRUSTED: &str = "无法验证 gh.exe 的 GitHub 官方签名，请从 cli.github.com 安装官方版本。";
const PREPARE_FAILED: &str =
    "无法准备受保护的 GitHub CLI 副本，请检查权限或将官方 CLI 安装到默认目录。";

fn machine_path(key: &str, name: &str) -> Option<PathBuf> {
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(key, KEY_READ | KEY_WOW64_64KEY)
        .ok()?;
    let path = PathBuf::from(key.get_value::<String, _>(name).ok()?);
    path.is_absolute().then_some(path)
}

pub(super) fn system_dir() -> Result<PathBuf, String> {
    machine_path(
        r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
        "SystemRoot",
    )
    .map(|p| p.join("System32"))
    .ok_or_else(|| CLI_START_FAILED.into())
}

fn no_links(path: &Path) -> bool {
    path.ancestors().all(|p| {
        p.symlink_metadata()
            .is_ok_and(|m| m.file_attributes() & 0x400 == 0)
    })
}

fn prepare(cache: &Path) -> Result<PathBuf, String> {
    // Do not load PowerShell modules or executables from the candidate PATH.
    let system = system_dir()?;
    let shell = system.join(r"WindowsPowerShell\v1.0\powershell.exe");
    let script: Vec<u8> = PREPARE.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut child = Command::new(shell)
        .current_dir(&system)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
        ])
        .arg(STANDARD.encode(script))
        .env("CRYPTOTOP_GH_DIR", cache)
        .env(
            "CRYPTOTOP_SEARCH_PATH",
            std::env::var_os("PATH").unwrap_or_default(),
        )
        .env("PATH", &system)
        .env_remove("PSModulePath")
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| PREPARE_FAILED)?;
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let path = cache.join("gh.exe");
                return match status.code() {
                    Some(0) if path.is_file() && no_links(&path) => Ok(path),
                    Some(2) => Err(MISSING_CLI.into()),
                    Some(3) => Err(UNTRUSTED.into()),
                    _ => Err(PREPARE_FAILED.into()),
                };
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(PREPARE_FAILED.into());
            }
        }
    }
}

fn cache_dir(roots: &[PathBuf], exe: &Path, owner: Option<&Path>) -> Result<PathBuf, String> {
    let parent = exe.parent().ok_or(PREPARE_FAILED)?;
    let runtime = if owner.is_some_and(|p| p.as_os_str().eq_ignore_ascii_case(exe.as_os_str())) {
        roots
            .first()
            .ok_or(PREPARE_FAILED)?
            .join("Crypto Top Startup")
    } else if roots.iter().any(|root| parent.starts_with(root)) {
        parent.to_path_buf()
    } else {
        return Err(PREPARE_FAILED.into());
    };
    Ok(runtime.join("crypto-top-gh"))
}

fn resolve() -> Result<PathBuf, String> {
    let roots: Vec<_> = ["ProgramFilesDir", "ProgramFilesDir (x86)"]
        .iter()
        .filter_map(|name| machine_path(r"SOFTWARE\Microsoft\Windows\CurrentVersion", name))
        .collect();
    for root in &roots {
        let path = root.join(r"GitHub CLI\gh.exe");
        if path.is_file() && no_links(&path) {
            return Ok(path);
        }
    }
    // NSIS also installs a protected login runtime for custom destinations.
    // Both instances share the same isolated CLI directory.
    let exe = std::env::current_exe().map_err(|_| PREPARE_FAILED)?;
    let owner = machine_path(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Crypto Top",
        "StartupOwner",
    );
    let cache = cache_dir(&roots, &exe, owner.as_deref())?;
    if !cache.parent().is_some_and(no_links) {
        return Err(PREPARE_FAILED.into());
    }
    prepare(&cache)
}

pub(super) fn cli_path() -> Result<PathBuf, String> {
    // Each sync makes multiple requests. Revalidate on the first use in every
    // process, and retry discovery after failures (e.g. a new CLI installation).
    static VERIFIED: OnceLock<PathBuf> = OnceLock::new();
    if let Some(path) = VERIFIED.get() {
        if no_links(path) && path.is_file() {
            return Ok(path.clone());
        }
    }
    let path = resolve()?;
    let _ = VERIFIED.set(path.clone());
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_protected_runtime_hosts_custom_cli_files() {
        let roots = [PathBuf::from(r"C:\Program Files")];
        let owner = Path::new(r"D:\Crypto Top\crypto-top-monitor.exe");
        let startup = Path::new(r"C:\Program Files\Crypto Top Startup\crypto-top-monitor.exe");
        let expected = Path::new(r"C:\Program Files\Crypto Top Startup\crypto-top-gh");
        assert_eq!(cache_dir(&roots, owner, Some(owner)).unwrap(), expected);
        assert_eq!(cache_dir(&roots, startup, Some(owner)).unwrap(), expected);
        assert!(cache_dir(&roots, owner, None).is_err());
        assert!(cache_dir(&roots, Path::new(r"C:\Program Files2\app.exe"), None).is_err());
        let standard = Path::new(r"C:\Program Files\Crypto Top\crypto-top-monitor.exe");
        assert_eq!(
            cache_dir(&roots, standard, None).unwrap(),
            standard.parent().unwrap().join("crypto-top-gh")
        );
    }

    #[test]
    #[ignore = "requires a signed gh on PATH and a logged-in github.com account, read-only"]
    fn signed_path_cli_reads_authenticated_account() {
        let dir = std::env::temp_dir().join(format!("crypto-top-gh-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let cache = dir.join("crypto-top-gh");
        let path = prepare(&cache).unwrap();
        assert_eq!(path, cache.join("gh.exe"));
        let reply = super::super::request_with_cli(&path, "GET", "user", None);
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_dir(cache).unwrap();
        std::fs::remove_dir(dir).unwrap();
        assert!(super::super::Account::from_response(reply.unwrap()).is_ok());
    }
}
