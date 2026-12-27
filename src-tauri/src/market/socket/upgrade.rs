//! Use the same HTTPS stack as the REST client so WebSockets also work via
//! system HTTP CONNECT proxies. The host is always a compiled-in exchange.
use super::config::Config;
use reqwest::{header::*, Client, StatusCode, Upgraded};
use tokio_tungstenite::{
    tungstenite::{
        handshake::{client::generate_key, derive_accept_key},
        protocol::Role,
    },
    WebSocketStream,
};

fn is_upgrade(headers: &HeaderMap, key: &str) -> bool {
    let token = |name: HeaderName, expected: &str| {
        headers
            .get_all(name)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|s| s.split(','))
            .any(|v| v.trim().eq_ignore_ascii_case(expected))
    };
    let mut accepted = headers.get_all(SEC_WEBSOCKET_ACCEPT).iter();
    token(CONNECTION, "upgrade")
        && token(UPGRADE, "websocket")
        && accepted
            .next()
            .is_some_and(|v| v.as_bytes() == derive_accept_key(key.as_bytes()).as_bytes())
        && accepted.next().is_none()
        && !headers.contains_key(SEC_WEBSOCKET_EXTENSIONS)
        && !headers.contains_key(SEC_WEBSOCKET_PROTOCOL)
}

pub(super) async fn connect(client: &Client, config: &Config) -> Option<WebSocketStream<Upgraded>> {
    let key = generate_key();
    let host_path = config.url.strip_prefix("wss://")?;
    let response = client
        .get(format!("https://{host_path}"))
        .header(CONNECTION, "Upgrade")
        .header(UPGRADE, "websocket")
        .header(SEC_WEBSOCKET_VERSION, "13")
        .header(SEC_WEBSOCKET_KEY, &key)
        .send()
        .await
        .ok()?;
    if response.status() != StatusCode::SWITCHING_PROTOCOLS || !is_upgrade(response.headers(), &key)
    {
        return None;
    }
    let stream = response.upgrade().await.ok()?;
    Some(WebSocketStream::from_raw_socket(stream, Role::Client, None).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_upgrade_the_requested_protocol_and_matching_handshake() {
        let key = generate_key();
        let accept = HeaderValue::from_str(&derive_accept_key(key.as_bytes())).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(CONNECTION, HeaderValue::from_static("keep-alive, Upgrade"));
        headers.insert(UPGRADE, HeaderValue::from_static("WebSocket"));
        assert!(!is_upgrade(&headers, &key));
        headers.insert(SEC_WEBSOCKET_ACCEPT, accept.clone());
        assert!(is_upgrade(&headers, &key));
        assert!(!is_upgrade(&headers, &generate_key()));
        headers.insert(
            SEC_WEBSOCKET_EXTENSIONS,
            HeaderValue::from_static("permessage-deflate"),
        );
        assert!(!is_upgrade(&headers, &key));
        headers.remove(SEC_WEBSOCKET_EXTENSIONS);
        headers.append(SEC_WEBSOCKET_ACCEPT, accept);
        assert!(!is_upgrade(&headers, &key));
    }
}
