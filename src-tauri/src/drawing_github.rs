//! Personal drawing snapshots. GitHub CLI owns authentication. Only this fixed
//! github.com repository and file can be addressed by the sync commands.

mod transport;
#[cfg(windows)]
mod windows_cli;

use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::drawing_snapshot::MAX_CONTENT_BYTES;
#[cfg(all(windows, test))]
use transport::request_with_cli;
use transport::{request, Reply};

const REPOSITORY: &str = "crypto-top-drawings";
const DESCRIPTION: &str = "Crypto Top private chart drawing sync (v1)";
const FILENAME: &str = "drawings.json";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const UNREACHABLE: &str = "暂时无法连接 GitHub，请在网络恢复后重试。本机画线会继续保存。";
const SIGN_IN: &str =
    "请用运行本应用的系统账号执行 gh auth login --hostname github.com --web，登录后重试。";
const BAD_RESPONSE: &str = "GitHub 返回了无法识别的数据，已保留本地画线";
const TOO_LARGE: &str = "画线同步文件超过大小上限，已保留本地数据";
const WRONG_REPO: &str = "GitHub 仓库的账号、私有状态或用途不匹配，已停止同步";
const NOT_FOUND: &str = "找不到原先绑定的 GitHub 私有仓库，请检查当前账号与仓库状态";
const CONFLICT: &str = "CLOUD_CONFLICT";
const MISSING_CLI: &str =
    "未找到 GitHub CLI。请从 cli.github.com 安装，或将 gh 所在目录加入 PATH 后重试。";
const CLI_START_FAILED: &str = "无法启动 GitHub CLI，请检查文件和执行权限后重试。";

#[derive(Debug, Serialize)]
pub struct RemoteSnapshot {
    pub revision: Option<String>,
    pub content: Option<String>,
}

fn http_error(status: u16) -> String {
    match status {
        401 => SIGN_IN,
        403 => "GitHub 拒绝访问。请确认当前账号有私有仓库权限，可用 gh auth refresh --hostname github.com -s repo 重新授权。",
        429 => "GitHub 请求已限流，请稍后同步。本机画线会继续保存。",
        404 => NOT_FOUND,
        _ => UNREACHABLE,
    }
    .into()
}

#[derive(Deserialize)]
struct Account {
    id: u64,
    login: String,
}

impl Account {
    fn from_response(reply: Reply) -> Result<Self, String> {
        if reply.status != 200 {
            return Err(http_error(reply.status));
        }
        let user: Self = serde_json::from_value(reply.body).map_err(|_| BAD_RESPONSE)?;
        if user.id == 0
            || user.login.is_empty()
            || user.login.len() > 100
            || !user
                .login
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(BAD_RESPONSE.into());
        }
        Ok(user)
    }
}

struct Repository {
    id: String,
    endpoint: String,
}

type Request<'a> = dyn Fn(&str, &str, Option<Value>) -> Result<Reply, String> + 'a;

fn repository(
    api: &Request<'_>,
    expected: Option<&str>,
    allow_create: bool,
) -> Result<Repository, String> {
    let user = Account::from_response(api("GET", "user", None)?)?;
    let endpoint = format!("repos/{}/{REPOSITORY}", user.login);
    let mut reply = api("GET", &endpoint, None)?;
    if reply.status == 404 && allow_create && expected.is_none() {
        let body = json!({"name": REPOSITORY, "description": DESCRIPTION, "private": true, "auto_init": true});
        reply = api("POST", "user/repos", Some(body))?;
        // A second device might have created the repository between GET and POST.
        if reply.status == 422 {
            reply = api("GET", &endpoint, None)?;
        }
    }
    if reply.status != 200 && reply.status != 201 {
        return Err(http_error(reply.status));
    }
    let repo = reply.body;
    let id = repo["id"]
        .as_u64()
        .filter(|n| *n != 0)
        .ok_or(BAD_RESPONSE)?
        .to_string();
    if repo["private"] != true
        || repo["visibility"] != "private"
        || repo["fork"] != false
        || repo["archived"] != false
        || repo["name"] != REPOSITORY
        || repo["description"] != DESCRIPTION
        || repo["owner"]["id"].as_u64() != Some(user.id)
        || repo["owner"]["type"] != "User"
        || !repo["owner"]["login"]
            .as_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(&user.login))
        || expected.is_some_and(|expected| expected != id)
    {
        return Err(WRONG_REPO.into());
    }
    Ok(Repository { id, endpoint })
}

pub fn enable_repo(expected_repo_id: Option<&str>) -> Result<String, String> {
    Ok(repository(&request, expected_repo_id, true)?.id)
}

fn valid_revision(value: &str) -> bool {
    value.len() == 40 && value.bytes().all(|c| c.is_ascii_hexdigit())
}

fn read_snapshot(api: &Request<'_>, repo_id: &str) -> Result<RemoteSnapshot, String> {
    let repo = repository(api, Some(repo_id), false)?;
    let root = format!("{}/contents", repo.endpoint);
    let reply = api("GET", &format!("{root}/{FILENAME}"), None)?;
    if reply.status == 404 {
        // GitHub also returns 404 when a token cannot read repository contents.
        // Only a readable root with a complete listing can establish absence.
        let listing = api("GET", &root, None)?;
        if listing.status != 200 {
            return Err(http_error(listing.status));
        }
        let files = listing.body.as_array().ok_or(BAD_RESPONSE)?;
        if files.len() >= 1000
            || files
                .iter()
                .any(|f| f["name"].as_str().is_none_or(|s| s == FILENAME))
        {
            return Err(BAD_RESPONSE.into());
        }
        return Ok(RemoteSnapshot {
            revision: None,
            content: None,
        });
    }
    if reply.status != 200 {
        return Err(http_error(reply.status));
    }
    let file = reply.body;
    let size = file["size"].as_u64().ok_or(BAD_RESPONSE)?;
    if size > MAX_CONTENT_BYTES as u64 {
        return Err(TOO_LARGE.into());
    }
    let revision = file["sha"]
        .as_str()
        .filter(|sha| valid_revision(sha))
        .ok_or(BAD_RESPONSE)?;
    if file["type"] != "file" || file["path"] != FILENAME || file["encoding"] != "base64" {
        return Err(BAD_RESPONSE.into());
    }
    let encoded: Vec<u8> = file["content"]
        .as_str()
        .ok_or(BAD_RESPONSE)?
        .bytes()
        .filter(|c| !c.is_ascii_whitespace())
        .collect();
    let decoded = STANDARD.decode(encoded).map_err(|_| BAD_RESPONSE)?;
    if decoded.len() != size as usize {
        return Err(BAD_RESPONSE.into());
    }
    let content = String::from_utf8(decoded).map_err(|_| BAD_RESPONSE)?;
    Ok(RemoteSnapshot {
        revision: Some(revision.into()),
        content: Some(content),
    })
}

pub fn pull(repo_id: &str) -> Result<RemoteSnapshot, String> {
    read_snapshot(&request, repo_id)
}

fn write_snapshot(
    api: &Request<'_>,
    repo_id: &str,
    revision: Option<&str>,
    content: &str,
) -> Result<String, String> {
    if content.len() > MAX_CONTENT_BYTES {
        return Err(TOO_LARGE.into());
    }
    if revision.is_some_and(|sha| !valid_revision(sha)) {
        return Err(BAD_RESPONSE.into());
    }
    let repo = repository(api, Some(repo_id), false)?;
    let endpoint = format!("{}/contents/{FILENAME}", repo.endpoint);
    let mut body = json!({"message": "Sync chart drawings", "content": STANDARD.encode(content)});
    if let Some(sha) = revision {
        body["sha"] = sha.into();
    }
    let reply = api("PUT", &endpoint, Some(body))?;
    match reply.status {
        200 | 201 => reply.body["content"]["sha"]
            .as_str()
            .filter(|sha| valid_revision(sha))
            .map(String::from)
            .ok_or_else(|| BAD_RESPONSE.into()),
        409 | 422 => Err(CONFLICT.into()),
        status => Err(http_error(status)),
    }
}

pub fn push(repo_id: &str, revision: Option<&str>, content: &str) -> Result<String, String> {
    write_snapshot(&request, repo_id, revision, content)
}

#[cfg(test)]
mod tests {
    use super::transport::parse_reply;
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;

    const SHA: &str = "0d8f54a90f237b1837f69cb18aca10af76acfd5e";
    const ROOT: &str = "repos/owner/crypto-top-drawings";
    const CONTENTS: &str = "repos/owner/crypto-top-drawings/contents";
    const FILE: &str = "repos/owner/crypto-top-drawings/contents/drawings.json";

    fn account() -> Value {
        json!({"login": "owner", "id": 7})
    }
    fn private_repo() -> Value {
        json!({"owner":{"id":7,"login":"Owner","type":"User"},"id":42,"private":true,
            "visibility":"private","name":REPOSITORY,"description":DESCRIPTION,"fork":false,
            "archived":false})
    }
    type Step = (&'static str, &'static str, Option<Value>, u16, Value);
    struct Mock(RefCell<VecDeque<Step>>);
    impl Mock {
        fn new(steps: Vec<Step>) -> Self {
            Self(RefCell::new(steps.into()))
        }
        fn call(&self, m: &str, path: &str, body: Option<Value>) -> Result<Reply, String> {
            let (method, endpoint, expected, status, response) =
                self.0.borrow_mut().pop_front().unwrap();
            assert_eq!((m, path, body), (method, endpoint, expected));
            Ok(Reply {
                status,
                body: response,
            })
        }
    }

    #[test]
    fn github_cli_decodes_http_without_exposing_auth_or_provider_messages() {
        let included = parse_reply(
            b"HTTP/2.0 200 OK\nContent-Type: application/json\r\n\r\n{\"id\":7,\"login\":\"owner\"}",
            Some(0),
        )
        .unwrap();
        assert_eq!(Account::from_response(included).unwrap().login, "owner");
        assert_eq!(
            parse_reply(b"HTTP/2.0 200 OK\nDate: today\n\n{\"id\":7}", Some(0))
                .unwrap()
                .body["id"],
            7
        );
        let fail = parse_reply(b"HTTP/2.0 404 Not Found\r\n\r\nprivate details", Some(1)).unwrap();
        assert_eq!(fail.status, 404);
        assert_eq!(fail.body, Value::Null);
        assert_eq!(parse_reply(b"", Some(4)).err().as_deref(), Some(SIGN_IN));
        assert_eq!(
            parse_reply(b"gh: private details", Some(1))
                .err()
                .as_deref(),
            Some(UNREACHABLE)
        );
        assert!(parse_reply(b"HTTP/1.1 200 OK\n\n{\"malformed\"", Some(0)).is_err());
        let limited = parse_reply(
            b"HTTP/2.0 403 Forbidden\nx-ratelimit-remaining: 0\n\n{}",
            Some(1),
        )
        .unwrap();
        assert_eq!(limited.status, 429);
        assert_ne!(http_error(limited.status), http_error(403));
    }

    #[test]
    fn resolves_the_active_local_account_before_addressing_any_repository() {
        let denied = Mock::new(vec![("GET", "user", None, 401, Value::Null)]);
        assert_eq!(
            repository(&|a, b, c| denied.call(a, b, c), None, true)
                .err()
                .as_deref(),
            Some(SIGN_IN)
        );

        let mut repo = private_repo();
        repo["owner"] = json!({"login":"second-user","id":99,"type":"User"});
        let other = Mock::new(vec![
            (
                "GET",
                "user",
                None,
                200,
                json!({"login":"second-user","id":99}),
            ),
            (
                "GET",
                "repos/second-user/crypto-top-drawings",
                None,
                200,
                repo,
            ),
        ]);
        assert_eq!(
            repository(&|a, b, c| other.call(a, b, c), None, true)
                .unwrap()
                .id,
            "42"
        );
        assert!(other.0.borrow().is_empty());
    }

    #[test]
    fn enabling_creates_only_a_private_initialized_repo_and_retains_an_existing_binding() {
        let mock = Mock::new(vec![
            ("GET", "user", None, 200, account()),
            ("GET", ROOT, None, 404, Value::Null),
            (
                "POST",
                "user/repos",
                Some(
                    json!({"name":REPOSITORY,"private":true,"description":DESCRIPTION,
                "auto_init":true}),
                ),
                201,
                private_repo(),
            ),
        ]);
        assert_eq!(
            repository(&|a, b, c| mock.call(a, b, c), None, true)
                .unwrap()
                .id,
            "42"
        );
        let missing = Mock::new(vec![
            ("GET", "user", None, 200, account()),
            ("GET", ROOT, None, 404, Value::Null),
        ]);
        assert_eq!(
            repository(&|a, b, c| missing.call(a, b, c), Some("42"), true)
                .err()
                .as_deref(),
            Some(NOT_FOUND)
        );
        for (key, value) in [
            ("private", json!(false)),
            ("visibility", json!("public")),
            ("description", json!("another app")),
            ("fork", json!(true)),
            ("id", json!(43)),
            ("owner", json!({"login":"other","id":99,"type":"User"})),
        ] {
            let mut repo = private_repo();
            repo[key] = value;
            let wrong = Mock::new(vec![
                ("GET", "user", None, 200, account()),
                ("GET", ROOT, None, 200, repo),
            ]);
            assert_eq!(
                write_snapshot(&|a, b, c| wrong.call(a, b, c), "42", None, "{}").unwrap_err(),
                WRONG_REPO
            );
        }
    }

    #[test]
    fn absent_file_requires_a_readable_root_listing() {
        for (status, listing, absent) in [
            (200, json!([{"name":"README.md"}]), true),
            (403, Value::Null, false),
            (200, json!([{"name":"drawings.json"}]), false),
            (404, Value::Null, false),
        ] {
            let mock = Mock::new(vec![
                ("GET", "user", None, 200, account()),
                ("GET", ROOT, None, 200, private_repo()),
                ("GET", FILE, None, 404, Value::Null),
                ("GET", CONTENTS, None, status, listing),
            ]);
            let result = read_snapshot(&|a, b, c| mock.call(a, b, c), "42");
            assert_eq!(result.is_ok(), absent);
            if let Ok(snapshot) = result {
                assert!(snapshot.content.is_none() && snapshot.revision.is_none());
            }
        }
    }

    #[test]
    fn reads_wrapped_base64_and_uploads_using_the_expected_blob_revision() {
        let text = r#"{"market":"ETHUSDT.P","note":"画线"}"#;
        let encoded = STANDARD.encode(text);
        let file = json!({"sha":SHA,"size":text.len(),"type":"file","path":FILENAME,"encoding":"base64",
                "content":format!("{}\n{}",&encoded[..20],&encoded[20..])});
        let mock = Mock::new(vec![
            ("GET", "user", None, 200, account()),
            ("GET", ROOT, None, 200, private_repo()),
            ("GET", FILE, None, 200, file),
        ]);
        let snapshot = read_snapshot(&|a, b, c| mock.call(a, b, c), "42").unwrap();
        assert_eq!(snapshot.content.as_deref(), Some(text));
        assert_eq!(snapshot.revision.as_deref(), Some(SHA));
        for (status, revision) in [(201, None), (200, Some(SHA)), (409, Some(SHA)), (422, None)] {
            let mut body = json!({"message":"Sync chart drawings","content":encoded});
            if let Some(sha) = revision {
                body["sha"] = sha.into();
            }
            let mock = Mock::new(vec![
                ("GET", "user", None, 200, account()),
                ("GET", ROOT, None, 200, private_repo()),
                (
                    "PUT",
                    FILE,
                    Some(body),
                    status,
                    json!({"content":{"sha":SHA}}),
                ),
            ]);
            let result = write_snapshot(&|a, b, c| mock.call(a, b, c), "42", revision, text);
            if status < 300 {
                assert_eq!(result.unwrap(), SHA);
            } else {
                assert_eq!(result.unwrap_err(), CONFLICT);
            }
        }
    }
}
