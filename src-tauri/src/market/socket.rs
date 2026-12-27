//! One self-contained reconnecting socket per exchange in a feed. No child
//! tasks outlive the feed, including during DNS, handshakes and retry delays.
mod config;
mod parser;
#[cfg(test)]
mod tests;
mod upgrade;

use super::{now_ms, Event, Product, Quote};
use config::Config;
use futures_util::{SinkExt, StreamExt};
use parser::Parser;
use std::{collections::HashMap, future::Future, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    sync::mpsc::Sender,
    time::{interval_at, sleep, sleep_until, timeout, Instant, MissedTickBehavior},
};
use tokio_tungstenite::{tungstenite::Message, WebSocketStream};

const HANDSHAKE: Duration = Duration::from_secs(12);
const ACK: Duration = Duration::from_secs(10);
const HEARTBEAT: Duration = Duration::from_secs(5);

pub(super) async fn run(
    client: reqwest::Client,
    source: &'static str,
    products: Vec<Product>,
    tx: Sender<Event>,
) {
    let mappings = products.into_iter().filter_map(|product| {
        let symbol = product.instrument(source)?.to_owned();
        Some((symbol, product.id))
    });
    let Some(config) = Config::new(source, mappings) else {
        return;
    };
    supervise(&config, &tx, || upgrade::connect(&client, &config)).await;
}

fn backoff(attempt: u32, random: f64) -> Duration {
    let base = (500_u32 << attempt.min(6)).min(30_000);
    Duration::from_millis((f64::from(base) * (0.75 + random * 0.5)).round() as u64)
}

async fn supervise<S, F>(config: &Config, tx: &Sender<Event>, mut connect: impl FnMut() -> F)
where
    S: AsyncRead + AsyncWrite + Unpin,
    F: Future<Output = Option<WebSocketStream<S>>>,
{
    let lifecycle = async {
        let mut failures = 0_u32;
        if tx
            .send(Event::Status(config.source, "connecting"))
            .await
            .is_err()
        {
            return;
        }
        loop {
            if let Ok(Some(stream)) = timeout(HANDSHAKE, connect()).await {
                session(config, tx, stream, &mut failures).await;
            }
            if tx
                .send(Event::Status(config.source, "reconnecting"))
                .await
                .is_err()
            {
                return;
            }
            sleep(backoff(failures, rand::random())).await;
            failures = failures.saturating_add(1);
        }
    };
    tokio::select! {
        _ = tx.closed() => {},
        _ = lifecycle => {},
    }
}

/// Keep the transport watchdog independent of per-instrument quote freshness.
/// A quiet custom product must not reconnect the shared socket.
struct Watchdog<'a> {
    last_message: Instant,
    sentinels: HashMap<&'a str, Instant>,
}

impl<'a> Watchdog<'a> {
    fn new(config: &'a Config, opened: Instant) -> Self {
        let sentinels = config
            .assets
            .values()
            .map(String::as_str)
            .filter(|id| matches!(*id, "BTC-USD" | "ETH-USD"))
            .map(|asset| (asset, opened))
            .collect();
        Self {
            last_message: opened,
            sentinels,
        }
    }

    fn expired(&self, config: &Config, now: Instant) -> bool {
        now.duration_since(self.last_message) > config.idle_timeout
            || self
                .sentinels
                .values()
                .any(|last| now.duration_since(*last) > config.quote_timeout)
    }

    fn record(&mut self, event: &Event) {
        if let Event::Quotes(quotes) = event {
            for quote in quotes {
                if let Some(last) = self.sentinels.get_mut(quote.asset.as_str()) {
                    *last = self.last_message;
                }
            }
        }
    }
}

async fn session<S: AsyncRead + AsyncWrite + Unpin>(
    config: &Config,
    tx: &Sender<Event>,
    mut stream: WebSocketStream<S>,
    failures: &mut u32,
) {
    if tx.send(Event::Status(config.source, "open")).await.is_err() {
        return;
    }
    let subscribe = async {
        for payload in config.subscriptions(now_ms()) {
            stream.feed(Message::text(payload.to_string())).await?;
        }
        stream.flush().await
    };
    if !matches!(timeout(ACK, subscribe).await, Ok(Ok(()))) {
        return;
    }
    let opened = Instant::now();
    let mut watchdog = Watchdog::new(config, opened);
    let mut heartbeat = interval_at(opened + HEARTBEAT, HEARTBEAT);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut parser = Parser::new(config);
    loop {
        tokio::select! {
            _ = sleep_until(opened + ACK), if parser.awaiting_ack() => break,
            _ = heartbeat.tick() => {
                if watchdog.expired(config, Instant::now()) {
                    break;
                }
                if let Some(ping) = config.ping(now_ms()) {
                    if !matches!(timeout(HEARTBEAT, stream.send(Message::text(ping))).await, Ok(Ok(()))) {
                        break;
                    }
                }
            }
            packet = stream.next() => {
                let Some(Ok(message)) = packet else { break };
                if message.is_close() {
                    break;
                }
                watchdog.last_message = Instant::now();
                // Tungstenite answers control pings automatically. Only application
                // messages can satisfy subscription or ticker requirements.
                if !(message.is_text() || message.is_binary()) {
                    continue;
                }
                match parser.parse(&message.into_data(), now_ms()) {
                    Err(_) => break,
                    Ok(None) => continue,
                    Ok(Some(event)) => {
                        *failures = 0;
                        watchdog.record(&event);
                        if tx.send(event).await.is_err() {
                            return;
                        }
                    }
                }
            }
        }
    }
    // Flush a close frame when possible, but never wait on an unresponsive peer.
    let _ = timeout(Duration::from_millis(250), stream.close(None)).await;
}
