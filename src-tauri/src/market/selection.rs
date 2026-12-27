use super::{
    forex, midnight,
    model::{Key, Row, Subscriptions, Venue},
    Quote, MARKETS, REST_MARKETS, STALE_MS,
};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct DisplayQuote {
    #[serde(flatten)]
    pub quote: Quote,
    pub stale: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub market_closed: bool,
    pub change_utc: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    pub revision: u32,
    pub status: &'static str,
    pub(super) prices: HashMap<String, Option<DisplayQuote>>,
    pub sources: HashMap<String, &'static str>,
    pub last_update_at: Option<i64>,
}

struct Stored {
    quote: Quote,
    closed: Option<std::ops::Range<i64>>,
}

pub(super) struct Book {
    pub subs: Subscriptions,
    pub chart: bool,
    pub revision: u32,
    pub sources: HashMap<String, &'static str>,
    quotes: HashMap<String, HashMap<String, Stored>>,
    pub opens: HashMap<Key, f64>,
    pub day: i64,
}

impl Book {
    pub fn new(subs: Subscriptions, chart: bool, now: i64) -> Self {
        let sources = MARKETS
            .iter()
            .map(|v| v.to_string())
            .chain(REST_MARKETS.iter().map(|v| format!("{v}Rest")))
            .map(|v| (v, "idle"))
            .collect();
        Self {
            subs,
            chart,
            revision: 0,
            sources,
            quotes: HashMap::new(),
            opens: HashMap::new(),
            day: midnight(now),
        }
    }

    pub fn same_pair(&self, subs: &Subscriptions, venue: &str, id: &str) -> bool {
        self.subs
            .instrument(venue, id)
            .is_some_and(|v| Some(v) == subs.instrument(venue, id))
    }

    pub fn replace(&mut self, subs: Subscriptions, revision: u32) {
        self.revision = revision;
        let old = std::mem::replace(&mut self.subs, subs);
        self.quotes.retain(|id, quotes| {
            quotes.retain(|_, item| {
                let v = &item.quote.market_source;
                old.instrument(v, id)
                    .is_some_and(|pair| Some(pair) == self.subs.instrument(v, id))
            });
            !quotes.is_empty()
        });
        self.opens.retain(|(v, id), _| {
            old.instrument(v, id)
                .is_some_and(|pair| Some(pair) == self.subs.instrument(v, id))
        });
    }

    pub fn accept(&mut self, q: Quote, now: i64) {
        let venue = q.market_source.as_str();
        let Some(wire) = self.subs.instrument(venue, &q.asset) else {
            return;
        };
        let rest = q.source.strip_suffix("Rest");
        if rest.unwrap_or(&q.source) != venue
            || !q.price.is_finite()
            || q.price <= 0.0
            || q.exchange_at <= 0
            || (rest.is_some() && !REST_MARKETS.contains(&venue))
        {
            return;
        }
        let entries = self.quotes.entry(q.asset.clone()).or_default();
        if (self.chart || venue == "bitget")
            && entries
                .get(&q.source)
                .is_some_and(|s| s.quote.exchange_at > q.exchange_at)
        {
            return;
        }
        let closed = if !self.chart && venue == "bitget" {
            forex::confirmed_break(wire, q.exchange_at, now)
        } else {
            None
        };
        entries.insert(q.source.clone(), Stored { quote: q, closed });
    }

    pub fn fresh_socket(&self, row: &Row, now: i64) -> bool {
        self.quotes.get(&row.id).is_some_and(|quotes| {
            row.markets.iter().any(|&v| {
                quotes
                    .get(v)
                    .is_some_and(|q| now - q.quote.received_at <= STALE_MS)
            })
        })
    }

    fn selected(&self, row: &Row, now: i64) -> Option<&Stored> {
        let quotes = self.quotes.get(&row.id)?;
        let allowed = |s: &&Stored| row.markets.contains(&s.quote.market_source.as_str());
        if let Some(preferred) = ["coinbase", "bybit", "okx"]
            .iter()
            .find_map(|&v| quotes.get(v).filter(allowed))
        {
            if now - preferred.quote.received_at <= 5_000 {
                return Some(preferred);
            }
        }
        // Stable ties use the original provider order, even for stale quotes.
        quotes.values().filter(allowed).max_by_key(|s| {
            let q = &s.quote;
            let ws = q.source == q.market_source;
            let fresh = now - q.received_at <= STALE_MS;
            let rank = if !fresh {
                0
            } else if ws {
                2
            } else {
                1
            };
            let priority = MARKETS
                .iter()
                .chain(REST_MARKETS.iter())
                .enumerate()
                .find(|(i, v)| (*i < MARKETS.len()) == ws && **v == q.market_source)
                .map_or(usize::MAX, |(i, _)| i);
            (rank, q.received_at, std::cmp::Reverse(priority))
        })
    }

    pub fn selected_markets(&self, now: i64) -> impl Iterator<Item = (Key, i64)> + '_ {
        self.subs.rows.iter().filter_map(move |row| {
            let q = &self.selected(row, now)?.quote;
            let v = venue(&q.market_source)?;
            let key = (v, row.id.clone());
            (v != "bitfinex"
                && midnight(q.exchange_at) == self.day
                && !self.opens.contains_key(&key))
            .then_some((key, q.exchange_at))
        })
    }

    pub fn snapshot(&self, now: i64) -> Snapshot {
        let mut prices = HashMap::with_capacity(self.subs.rows.len());
        let (mut closed, mut fresh, mut count) = (0, 0, 0);
        let mut last_update_at = None;
        for row in &self.subs.rows {
            let value = self.selected(row, now).map(|s| {
                let quote = &s.quote;
                let market_closed = s.closed.as_ref().is_some_and(|pause| pause.contains(&now));
                let stale = !market_closed && now - quote.received_at > STALE_MS;
                count += 1;
                closed += usize::from(market_closed);
                fresh += usize::from(!market_closed && !stale);
                last_update_at = last_update_at.max(Some(quote.received_at));
                let change_utc = venue(&quote.market_source)
                    .filter(|_| {
                        midnight(now) == self.day && midnight(quote.exchange_at) == self.day
                    })
                    .and_then(|v| self.opens.get(&(v, row.id.clone())))
                    .map(|open| (quote.price / open - 1.0) * 100.0)
                    .filter(|n| n.is_finite());
                DisplayQuote {
                    quote: quote.clone(),
                    stale,
                    market_closed,
                    change_utc,
                }
            });
            prices.insert(row.key.clone(), value);
        }
        let active = prices.len() - closed;
        let status = if closed > 0 && active == 0 {
            "closed"
        } else if active > 0 && fresh == active {
            "live"
        } else if fresh > 0 {
            "partial"
        } else if count > closed {
            "reconnecting"
        } else if self.sources.values().any(|&s| s != "idle") {
            "connecting"
        } else {
            "offline"
        };
        Snapshot {
            revision: self.revision,
            status,
            prices,
            sources: self.sources.clone(),
            last_update_at,
        }
    }
}

fn venue(source: &str) -> Option<Venue> {
    MARKETS.into_iter().find(|v| *v == source)
}
