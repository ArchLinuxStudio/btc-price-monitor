//! Execute the local GitHub CLI with bounded time and output, then parse its HTTP response.

use std::io::{Read, Write};
#[cfg(not(windows))]
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde_json::Value;

#[cfg(windows)]
use super::windows_cli::{self, cli_path};
use super::{
    BAD_RESPONSE, CLI_START_FAILED, MAX_CONTENT_BYTES, MISSING_CLI, REQUEST_TIMEOUT, SIGN_IN,
    TOO_LARGE, UNREACHABLE,
};

const MAX_RESPONSE_BYTES: usize = MAX_CONTENT_BYTES * 2 + 65536;

#[cfg(not(windows))]
fn cli_path() -> Result<PathBuf, String> {
    // GUI apps, particularly macOS app bundles, often have a minimal PATH.
    for path in [
        "/usr/bin/gh",
        "/opt/homebrew/bin/gh",
        "/usr/local/bin/gh",
        "/snap/bin/gh",
    ] {
        let path = PathBuf::from(path);
        if path.is_file() {
            return Ok(path);
        }
    }
    // Linux package managers can install gh in other PATH directories.
    if let Some(path) = std::env::var_os("PATH").and_then(|value| {
        std::env::split_paths(&value)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join("gh"))
            .find(|exe| exe.is_file())
    }) {
        return Ok(path);
    }
    Err(MISSING_CLI.into())
}

pub(super) struct Reply {
    pub(super) status: u16,
    pub(super) body: Value,
}

pub(super) fn parse_reply(output: &[u8], exit_code: Option<i32>) -> Result<Reply, String> {
    // gh reserves exit code 4 for required authentication. With no local
    // account configured, gh exits before making an HTTP request.
    if exit_code == Some(4) {
        return Err(SIGN_IN.into());
    }
    if output.len() > MAX_RESPONSE_BYTES {
        return Err(TOO_LARGE.into());
    }
    // gh api --include prints a status line, response headers and JSON, even
    // for HTTP failures. Never expose these bytes (or raw CLI error output).
    let text = std::str::from_utf8(output).map_err(|_| BAD_RESPONSE)?;
    let (headers, body) = text
        .split_once("\r\n\r\n")
        .or_else(|| text.split_once("\n\n"))
        .ok_or(UNREACHABLE)?;
    let mut status_line = headers
        .lines()
        .next()
        .unwrap_or_default()
        .split_whitespace();
    if !status_line.next().unwrap_or_default().starts_with("HTTP/") {
        return Err(BAD_RESPONSE.into());
    }
    let status: u16 = status_line
        .next()
        .and_then(|code| code.parse().ok())
        .ok_or(BAD_RESPONSE)?;
    if (200..300).contains(&status) && exit_code != Some(0) {
        return Err(UNREACHABLE.into());
    }
    // GitHub can report throttling as 403 as well as 429.
    if status == 403
        && headers
            .lines()
            .filter_map(|line| line.split_once(':'))
            .any(|(key, value)| {
                key.eq_ignore_ascii_case("retry-after")
                    || (key.eq_ignore_ascii_case("x-ratelimit-remaining") && value.trim() == "0")
            })
    {
        return Ok(Reply {
            status: 429,
            body: Value::Null,
        });
    }
    let body = if (200..300).contains(&status) {
        serde_json::from_str(body).map_err(|_| BAD_RESPONSE)?
    } else {
        Value::Null
    };
    Ok(Reply { status, body })
}

pub(super) fn request(method: &str, endpoint: &str, input: Option<Value>) -> Result<Reply, String> {
    let path = cli_path()?;
    request_with_cli(&path, method, endpoint, input)
}

pub(super) fn request_with_cli(
    path: &std::path::Path,
    method: &str,
    endpoint: &str,
    input: Option<Value>,
) -> Result<Reply, String> {
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000)
            .env("PATH", windows_cli::system_dir()?);
    }
    cmd.current_dir(path.parent().ok_or(MISSING_CLI)?)
        .args([
            "api",
            "--hostname",
            "github.com",
            "--include",
            "--method",
            method,
            endpoint,
        ])
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_TELEMETRY", "false")
        .env("NO_COLOR", "1")
        .env_remove("CLICOLOR_FORCE")
        .env_remove("GH_DEBUG")
        .env_remove("GH_FORCE_TTY")
        .env_remove("GH_HOST")
        .env_remove("GH_REPO")
        .env_remove("GH_TOKEN")
        .env_remove("GITHUB_TOKEN")
        .env_remove("GH_HTTP_UNIX_SOCKET")
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if input.is_some() {
        cmd.args(["--input", "-"]).stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    let mut child = cmd.spawn().map_err(|_| CLI_START_FAILED)?;
    if let (Some(body), Some(mut stdin)) = (input, child.stdin.take()) {
        std::thread::spawn(move || {
            let _ = serde_json::to_writer(&mut stdin, &body);
            let _ = stdin.flush();
        });
    }
    let stdout = child.stdout.take().expect("piped gh response");
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout
            .take((MAX_RESPONSE_BYTES + 1) as u64)
            .read_to_end(&mut bytes);
        let _ = sender.send(result.map(|_| bytes));
    });
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(UNREACHABLE.into());
            }
        }
    };
    let bytes = receiver
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| UNREACHABLE)?
        .map_err(|_| UNREACHABLE)?;
    parse_reply(&bytes, status.code())
}
