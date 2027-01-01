use super::*;
use crate::market::{engine, selection::Snapshot, Clients, Product};
use std::{cell::Cell, sync::Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::{net::TcpListener, sync::mpsc, time::timeout};
use winreg::types::ToRegValue;

fn proxy(server: &str, bypass: &str) -> Proxy {
    Proxy::Enabled {
        server: Some(server.to_reg_value()),
        bypass: Some(bypass.to_reg_value()),
    }
}

fn pool(proxy: Option<Proxy>, now: Instant) -> Pool {
    Pool {
        client: Arc::new(build().unwrap()),
        proxy,
        next_check: now + CHECK_INTERVAL,
    }
}

#[test]
fn a_stable_route_is_reused_and_a_change_replaces_the_shared_client_once() {
    let mut now = Instant::now();
    let mut state = pool(Some(Proxy::Disabled), now);
    let initial = state.client.clone();
    state.refresh(now, || panic!("early probe"), || panic!("early rebuild"));
    now += CHECK_INTERVAL;
    state.refresh(now, || Ok(Proxy::Disabled), || panic!("stable route"));
    assert!(Arc::ptr_eq(&initial, &state.client));
    for read in [
        || Ok(proxy("localhost:1", "")),
        || Ok(proxy("localhost:2", "")),
        || Ok(proxy("localhost:2", "localhost")),
        || Ok(Proxy::Disabled),
    ] {
        now += CHECK_INTERVAL;
        let previous = state.client.clone();
        state.refresh(now, read, build);
        assert!(!Arc::ptr_eq(&previous, &state.client));
        state.refresh(
            now,
            || panic!("duplicate probe"),
            || panic!("duplicate rebuild"),
        );
        now += CHECK_INTERVAL;
        state.refresh(now, read, || panic!("unchanged route"));
    }
}

#[test]
fn read_failure_build_failure_and_mid_build_change_are_retried() {
    let mut now = Instant::now();
    let mut state = pool(None, now);
    let original = state.client.clone();
    now += CHECK_INTERVAL;
    state.refresh(
        now,
        || Err(io::ErrorKind::PermissionDenied.into()),
        || panic!("unreadable"),
    );
    assert!(Arc::ptr_eq(&original, &state.client));
    now += CHECK_INTERVAL;
    state.refresh(
        now,
        || Ok(Proxy::Disabled),
        || Client::builder().user_agent("\n").build(),
    );
    assert!(Arc::ptr_eq(&original, &state.client));
    now += CHECK_INTERVAL;
    let first = Cell::new(true);
    state.refresh(
        now,
        || {
            Ok(if first.replace(false) {
                Proxy::Disabled
            } else {
                proxy("localhost:1", "")
            })
        },
        build,
    );
    assert!(Arc::ptr_eq(&original, &state.client));
    assert!(state.proxy.is_none());
    now += CHECK_INTERVAL;
    state.refresh(now, || Ok(proxy("localhost:1", "")), build);
    assert!(!Arc::ptr_eq(&original, &state.client));
    let restored = state.client.clone();
    now += CHECK_INTERVAL;
    state.refresh(
        now,
        || Err(io::ErrorKind::PermissionDenied.into()),
        || panic!("read failure"),
    );
    assert!(Arc::ptr_eq(&restored, &state.client));
    assert!(state.proxy == Some(proxy("localhost:1", "")));
}

#[test]
fn missing_settings_are_distinct_from_read_failures() {
    assert_eq!(
        optional::<u32>(Err(io::ErrorKind::NotFound.into())).unwrap(),
        None
    );
    assert!(optional::<String>(Err(io::ErrorKind::PermissionDenied.into())).is_err());
}

/// Stall the first connections locally, then let the actual Windows proxy
/// reader discover the user's current route. Never write to Internet Settings.
#[tokio::test]
#[ignore = "requires public Coinbase connectivity"]
async fn live_login_route_recovery() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let stalled = Client::builder()
        .proxy(reqwest::Proxy::all(format!("http://{address}")).unwrap())
        .build()
        .unwrap();
    let clients = Clients {
        shared: Arc::new(Mutex::new(Pool {
            client: Arc::new(stalled),
            proxy: Some(proxy(&address, "")),
            next_check: Instant::now() + CHECK_INTERVAL,
        })),
    };
    let initial = clients.current();
    let btc: Product = serde_json::from_value(serde_json::json!({
        "id":"BTC-USD", "symbol":"BTC", "venue":"coinbase"
    }))
    .unwrap();
    let (tx, mut frames) = mpsc::unbounded_channel();
    let mut controls = Vec::new();
    let mut feeds = Vec::new();
    for chart in [false, true] {
        let sender = tx.clone();
        let channel = Channel::<Snapshot>::new(move |body| {
            if let InvokeResponseBody::Json(raw) = body {
                let value: serde_json::Value = serde_json::from_str(&raw).unwrap();
                let row = &value["prices"]["coinbase:BTC-USD"];
                if row["price"].is_number() && row["marketSource"] == "coinbase" {
                    let _ = sender.send((
                        chart,
                        row["transport"] == "ws",
                        row["changeUtc"].is_number(),
                    ));
                }
            }
            Ok(())
        });
        let (control, receiver) = mpsc::unbounded_channel();
        controls.push(control);
        feeds.push(tokio::spawn(engine::run(
            clients.clone(),
            vec![btc.clone()],
            chart,
            receiver,
            channel,
        )));
    }
    let _blocked = timeout(Duration::from_secs(2), listener.accept())
        .await
        .unwrap()
        .unwrap();
    assert!(frames.try_recv().is_err());
    let mut socket_quotes = [false; 2];
    let mut monitor_open = false;
    let recovered = timeout(Duration::from_secs(40), async {
        while let Some((chart, ws, open)) = frames.recv().await {
            socket_quotes[usize::from(chart)] |= ws;
            monitor_open |= !chart && open;
            if socket_quotes == [true, true] && monitor_open {
                break;
            }
        }
    })
    .await;
    drop(controls);
    for feed in feeds {
        feed.await.unwrap();
    }
    assert!(!Arc::ptr_eq(&initial, &clients.current()));
    println!("WS quotes (monitor/chart): {socket_quotes:?}, monitor UTC open: {monitor_open}");
    assert!(recovered.is_ok());
}
