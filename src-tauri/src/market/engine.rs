//! One owner of the live book per WebView. Network tasks return data through
//! private queues and never mutate the book or publish directly to the UI.
use super::{
    midnight,
    model::{Key, Subscriptions, Venue},
    now_ms, rest,
    selection::{Book, Snapshot},
    socket, Control, Event, Product, Quote, REST_MARKETS,
};
use futures_util::{stream, StreamExt};
use reqwest::Client;
use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    sync::mpsc,
    task::JoinSet,
    time::{interval, sleep_until, timeout, Instant, MissedTickBehavior},
};

const POLL_MS: i64 = 5_000;
const DEADLINE: Duration = Duration::from_secs(8);
const CONCURRENCY: usize = 3;

struct Sockets {
    _tasks: JoinSet<()>,
    events: mpsc::Receiver<Event>,
}

impl Sockets {
    fn start(client: &Client, subs: &Subscriptions) -> Self {
        let mut tasks = JoinSet::new();
        let (tx, events) = mpsc::channel(256);
        for (&v, products) in &subs.listings {
            if v != "bitget" {
                tasks.spawn(socket::run(
                    client.clone(),
                    v,
                    products.values().cloned().collect(),
                    tx.clone(),
                ));
            }
        }
        Self {
            _tasks: tasks,
            events,
        }
    }
}

struct TickResult {
    fx: bool,
    attempted: HashSet<Venue>,
    quotes: Vec<Quote>,
    cooldown: i64,
}

#[derive(Default)]
struct Poller {
    tasks: JoinSet<TickResult>,
    fx_busy: bool,
    busy: bool,
    next_fx: i64,
    next: i64,
    fx_retry: i64,
}

impl Poller {
    fn reset(&mut self) {
        *self = Self {
            fx_retry: self.fx_retry,
            ..Self::default()
        };
    }

    fn schedule(&mut self, book: &mut Book, client: &Client, now: i64) {
        if !self.fx_busy && now >= self.next_fx.max(self.fx_retry) {
            if let Some(pairs) = book.subs.listings.get("bitget") {
                self.fx_busy = true;
                self.next_fx = now + POLL_MS;
                book.sources.insert("bitgetRest".into(), "connecting");
                let products: Vec<_> = pairs.values().cloned().collect();
                let client = client.clone();
                self.tasks.spawn(async move {
                    let (quotes, cooldown) =
                        timeout(DEADLINE, rest::tickers(&client, "bitget", &products, now))
                            .await
                            .unwrap_or_default();
                    TickResult {
                        fx: true,
                        attempted: HashSet::from(["bitget"]),
                        quotes,
                        cooldown,
                    }
                });
            }
        }
        if self.busy || now < self.next {
            return;
        }
        let work = fallback_work(book, now);
        let attempted: HashSet<_> = work.iter().map(|(v, _)| *v).collect();
        for v in REST_MARKETS.into_iter().filter(|&v| v != "bitget") {
            book.sources.insert(
                format!("{v}Rest"),
                if attempted.contains(v) {
                    "connecting"
                } else {
                    "idle"
                },
            );
        }
        if !book.chart || !work.is_empty() {
            self.next = now + POLL_MS;
        }
        if work.is_empty() {
            return;
        }
        self.busy = true;
        let client = client.clone();
        self.tasks.spawn(async move {
            let mut result = TickResult {
                fx: false,
                attempted,
                quotes: Vec::new(),
                cooldown: 0,
            };
            let mut requests = Vec::with_capacity(work.len());
            for (v, p) in work {
                let client = client.clone();
                requests.push(async move { rest::tickers(&client, v, &[p], now).await });
            }
            let mut pending = stream::iter(requests).buffer_unordered(CONCURRENCY);
            // A timeout discards unfinished requests only, not successful siblings.
            let _ = timeout(DEADLINE, async {
                while let Some((batch, delay)) = pending.next().await {
                    result.quotes.extend(batch);
                    result.cooldown = result.cooldown.max(delay);
                }
            })
            .await;
            result
        });
    }

    fn finish(&mut self, book: &mut Book, result: TickResult, now: i64) {
        if result.fx {
            self.fx_busy = false;
            self.fx_retry = self.fx_retry.max(now + result.cooldown);
        } else {
            self.busy = false;
            if book.chart {
                self.next = self.next.max(now + result.cooldown);
            }
        }
        for v in result.attempted {
            let ok = result.quotes.iter().any(|q| q.market_source == v);
            book.sources
                .insert(format!("{v}Rest"), if ok { "open" } else { "reconnecting" });
        }
        for q in result.quotes {
            book.accept(q, now);
        }
    }
}

fn fallback_work(book: &Book, now: i64) -> Vec<(Venue, Product)> {
    let mut seen = HashSet::new();
    let mut work = Vec::new();
    for row in &book.subs.rows {
        if book.fresh_socket(row, now) {
            continue;
        }
        for &v in &row.markets {
            if v != "bitget" && REST_MARKETS.contains(&v) && seen.insert((v, &row.id)) {
                work.push((v, book.subs.listings[v][&row.id].clone()));
            }
        }
    }
    work
}

struct OpenResult {
    source: Venue,
    day: i64,
    products: Vec<Product>,
    prices: HashMap<String, f64>,
    cooldown: i64,
}

#[derive(Default)]
struct OpenQueue {
    tasks: JoinSet<OpenResult>,
    busy: HashSet<Venue>,
    retry: HashMap<Key, (u32, i64)>,
    next_fx: i64,
}

impl OpenQueue {
    fn reset(&mut self, book: &Book, subs: &Subscriptions) {
        self.tasks = JoinSet::new();
        self.busy.clear();
        self.retry.retain(|(v, id), _| book.same_pair(subs, v, id));
    }

    fn schedule(&mut self, book: &Book, client: &Client, now: i64, fx_retry: i64) {
        if book.chart {
            return;
        }
        let mut batches: HashMap<Venue, Vec<Product>> = HashMap::new();
        let mut seen = HashSet::new();
        for (key, exchange_at) in book.selected_markets(now) {
            let (v, id) = &key;
            if self.busy.contains(v) || (*v == "bitget" && now < self.next_fx.max(fx_retry)) {
                continue;
            }
            let batch = batches.entry(v).or_default();
            if *v == "bitget" && batch.len() >= CONCURRENCY {
                continue;
            }
            let retry = self
                .retry
                .entry(key.clone())
                .or_insert_with(|| (0, now + (book.day + 2_000 - exchange_at).max(0)));
            if now >= retry.1 && seen.insert(key.clone()) {
                batch.push(book.subs.listings[v][id].clone());
            }
        }
        for (source, products) in batches {
            if products.is_empty() {
                continue;
            }
            if source == "bitget" {
                self.next_fx = now + 1_000;
            }
            self.busy.insert(source);
            let client = client.clone();
            let day = book.day;
            self.tasks.spawn(async move {
                let (prices, cooldown) =
                    rest::opens(&client, source, &products, day, DEADLINE).await;
                OpenResult {
                    source,
                    products,
                    day,
                    prices,
                    cooldown,
                }
            });
        }
    }

    fn finish(&mut self, book: &mut Book, result: OpenResult, now: i64) {
        self.busy.remove(result.source);
        if result.day != book.day || result.day != midnight(now) {
            return;
        }
        for p in result.products {
            let key = (result.source, p.id);
            if let Some(&price) = result
                .prices
                .get(&key.1)
                .filter(|v| v.is_finite() && **v > 0.0)
            {
                self.retry.remove(&key);
                book.opens.insert(key, price);
            } else {
                let (attempt, at) = self.retry.entry(key).or_default();
                *at = now + (2_000_i64 << (*attempt).min(5)).min(60_000);
                *attempt = attempt.saturating_add(1);
            }
        }
    }
}

fn rollover(book: &mut Book, opens: &mut OpenQueue, now: i64) {
    if midnight(now) != book.day {
        book.day = midnight(now);
        book.opens.clear();
        *opens = OpenQueue::default();
    }
}

fn socket_event(book: &mut Book, opens: &mut OpenQueue, event: Event, now: i64) {
    // The first event after UTC midnight can be the daily open itself.
    rollover(book, opens, now);
    match event {
        Event::Status(v, status) => {
            book.sources.insert(v.into(), status);
        }
        Event::Quotes(batch) => {
            for quote in batch {
                book.accept(quote, now);
            }
        }
        Event::Open {
            source,
            asset,
            day_start,
            price,
        } => {
            if !book.chart
                && source == "bitfinex"
                && day_start == book.day
                && price > 0.0
                && price.is_finite()
                && book.subs.instrument(source, &asset).is_some()
            {
                book.opens.insert((source, asset), price);
            }
        }
    }
}

pub(super) async fn run(
    client: Client,
    products: Vec<Product>,
    chart: bool,
    mut controls: mpsc::UnboundedReceiver<Control>,
    output: Channel<Snapshot>,
) {
    let mut book = Book::new(Subscriptions::new(products), chart, now_ms());
    let mut sockets = Sockets::start(&client, &book.subs);
    let mut poll = Poller::default();
    let mut opens = OpenQueue::default();
    let mut clock = interval(Duration::from_secs(1));
    clock.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut dirty = false;
    let mut frame = Instant::now();
    loop {
        tokio::select! {
            command = controls.recv() => {
                match command {
                    None | Some(Control::Stop) => break,
                    Some(Control::Reconnect) => {
                        sockets = Sockets::start(&client, &book.subs);
                        poll.next = 0;
                        poll.next_fx = 0;
                    }
                    Some(Control::Replace { products, revision }) => {
                        let next = Subscriptions::new(products);
                        if !book.subs.same_instruments(&next) {
                            // Drop the old workers and their queue before accepting new quotes.
                            sockets = Sockets::start(&client, &next);
                            poll.reset();
                            opens.reset(&book, &next);
                            book.sources.values_mut().for_each(|s| *s = "idle");
                        }
                        book.replace(next, revision);
                    }
                }
                poll.schedule(&mut book, &client, now_ms());
            }
            Some(event) = sockets.events.recv() => {
                socket_event(&mut book, &mut opens, event, now_ms());
            }
            Some(result) = poll.tasks.join_next() => {
                let Ok(result) = result else { break };
                poll.finish(&mut book, result, now_ms());
            }
            Some(result) = opens.tasks.join_next() => {
                let Ok(result) = result else { break };
                let now = now_ms();
                if result.cooldown > 0 {
                    poll.fx_retry = poll.fx_retry.max(now + result.cooldown);
                }
                opens.finish(&mut book, result, now);
            }
            _ = clock.tick() => { poll.schedule(&mut book, &client, now_ms()); }
            _ = sleep_until(frame), if dirty => {}
        }
        let now = now_ms();
        rollover(&mut book, &mut opens, now);
        // Monitor repaints can be coalesced. Each chart update must reach the
        // candle synchronizer, including intermediate highs and lows.
        if chart || Instant::now() >= frame {
            opens.schedule(&book, &client, now, poll.fx_retry);
            if output.send(book.snapshot(now)).is_err() {
                break;
            }
            frame = Instant::now() + Duration::from_millis(33);
            dirty = false;
        } else {
            dirty = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::DAY;
    use serde_json::json;

    fn listing() -> Product {
        serde_json::from_value(
            json!({"id":"BTC-USD","symbol":"BTC","krakenSymbol":"BTC/USD",
        "bitfinexSymbol":"tBTCUSD"}),
        )
        .unwrap()
    }

    #[test]
    fn first_new_day_open_survives_rollover_and_late_old_day_requests_do_not() {
        let mut book = Book::new(Subscriptions::new(vec![listing()]), false, DAY - 1);
        let mut opens = OpenQueue::default();
        let key = ("coinbase", "BTC-USD".to_string());
        book.opens.insert(key.clone(), 1.0);
        let open = Event::Open {
            source: "bitfinex",
            asset: "BTC-USD".to_owned(),
            day_start: DAY,
            price: 50.0,
        };
        socket_event(&mut book, &mut opens, open, DAY);
        let old = OpenResult {
            source: "coinbase",
            day: 0,
            products: vec![listing()],
            prices: HashMap::from([("BTC-USD".to_owned(), 2.0)]),
            cooldown: 0,
        };
        opens.finish(&mut book, old, DAY + 1);
        assert!(!book.opens.contains_key(&key));
        assert_eq!(book.opens[&("bitfinex", "BTC-USD".into())], 50.0);
    }

    #[test]
    fn repeated_missing_opens_back_off_and_success_resets_attempts() {
        let mut book = Book::new(Subscriptions::new(vec![listing()]), false, DAY);
        let mut opens = OpenQueue::default();
        let key = ("coinbase", "BTC-USD".to_string());
        let result = |prices| OpenResult {
            source: "coinbase",
            day: DAY,
            products: vec![listing()],
            prices,
            cooldown: 0,
        };
        let mut now = DAY;
        for seconds in [2, 4, 8, 16, 32, 60, 60] {
            opens.finish(&mut book, result(HashMap::new()), now);
            now += seconds * 1_000;
            assert_eq!(opens.retry[&key].1, now);
        }
        opens.finish(
            &mut book,
            result(HashMap::from([("BTC-USD".into(), 125.0)])),
            now,
        );
        assert!(opens.retry.is_empty());
        assert_eq!(book.opens[&key], 125.0);
    }

    #[test]
    fn fallback_only_uses_uncovered_rows_and_requests_are_deduplicated() {
        let mut pin = listing();
        pin.venue = Some("coinbase".to_owned());
        let mut book = Book::new(Subscriptions::new(vec![listing(), pin]), false, DAY);
        assert_eq!(fallback_work(&book, DAY).len(), 1);
        let mut quote = Quote {
            asset: "BTC-USD".into(),
            source: "kraken".into(),
            market_source: "kraken".into(),
            price: 200.0,
            transport: "ws".into(),
            source_label: "Kraken".into(),
            exchange_at: DAY,
            received_at: DAY,
        };
        book.accept(quote.clone(), DAY);
        assert_eq!(fallback_work(&book, DAY).len(), 1);
        quote.source = "coinbase".into();
        quote.market_source = "coinbase".into();
        book.accept(quote, DAY);
        assert!(fallback_work(&book, DAY + 12_000).is_empty());
        assert_eq!(fallback_work(&book, DAY + 12_001).len(), 1);
    }
}
