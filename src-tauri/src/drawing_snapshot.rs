//! Strict drawing document schema and transfer validation shared by sync commands.

use std::collections::HashSet;

use serde::Deserialize;

pub(crate) const MAX_CONTENT_BYTES: usize = 900_000;
const INVALID_DOCUMENT: &str = "画线备份内容无效或过大，已保留现有数据";
const MAX_TIMESTAMP: u64 = 8_640_000_000_000_000;
const MAX_PATH_POINTS: usize = 512; // Excludes the separately stored start anchor.

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Anchor {
    time: u64,
    price: f64,
}

impl Anchor {
    fn valid(&self) -> bool {
        self.time <= MAX_TIMESTAMP && self.price.is_finite() && self.price >= 0.0
    }
}

// Lock state is validated here and travels in the original document bytes.
// Older drawings omit it. A present value must be a JSON boolean.
#[derive(Deserialize)]
#[serde(tag = "tool", deny_unknown_fields)]
enum Drawing {
    #[serde(
        rename = "horizontal",
        alias = "vertical",
        alias = "horizontal-ray",
        alias = "cross-line",
        alias = "arrow-up",
        alias = "arrow-down"
    )]
    Single {
        start: Anchor,
        #[serde(default, rename = "locked")]
        _locked: bool,
    },
    #[serde(rename = "text")]
    Text {
        start: Anchor,
        text: String,
        #[serde(default, rename = "locked")]
        _locked: bool,
    },
    #[serde(
        rename = "brush",
        alias = "highlighter",
        alias = "path",
        alias = "polyline"
    )]
    Path {
        start: Anchor,
        points: Vec<Anchor>,
        #[serde(default, rename = "locked")]
        _locked: bool,
    },
    #[serde(
        rename = "trend",
        alias = "rectangle",
        alias = "circle",
        alias = "fibonacci",
        alias = "fib-time-zone",
        alias = "extended",
        alias = "ray",
        alias = "arrow",
        alias = "arrow-marker",
        alias = "range",
        alias = "date-range",
        alias = "price-range"
    )]
    Double {
        start: Anchor,
        end: Anchor,
        #[serde(default, rename = "locked")]
        _locked: bool,
    },
    #[serde(
        rename = "channel",
        alias = "triangle",
        alias = "ellipse",
        alias = "curve",
        alias = "arc",
        alias = "rotated-rectangle",
        alias = "pitchfork",
        alias = "fib-extension",
        alias = "trend-fib-time"
    )]
    Triple {
        start: Anchor,
        end: Anchor,
        third: Anchor,
        #[serde(default, rename = "locked")]
        _locked: bool,
    },
    #[serde(rename = "double-curve")]
    DoubleCurve {
        start: Anchor,
        end: Anchor,
        third: Anchor,
        fourth: Anchor,
        #[serde(default, rename = "locked")]
        _locked: bool,
    },
}

impl Drawing {
    fn valid(&self) -> bool {
        match self {
            Self::Single { start, .. } => start.valid(),
            Self::Text { start, text, .. } => {
                // Match normalizeDrawingText: count Unicode scalars, allow LF
                // within a note and trim ECMAScript whitespace (including BOM).
                start.valid()
                    && !text.is_empty()
                    && text.chars().count() <= 500
                    && text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') == text
                    && text.chars().all(|c| {
                        c == '\n' || (!c.is_control() && c != '\u{2028}' && c != '\u{2029}')
                    })
            }
            Self::Path { start, points, .. } => {
                start.valid()
                    && (1..=MAX_PATH_POINTS).contains(&points.len())
                    && points.iter().all(Anchor::valid)
            }
            Self::Double { start, end, .. } => start.valid() && end.valid(),
            Self::Triple {
                start, end, third, ..
            } => start.valid() && end.valid() && third.valid(),
            Self::DoubleCurve {
                start,
                end,
                third,
                fourth,
                ..
            } => start.valid() && end.valid() && third.valid() && fourth.valid(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Market {
    source: String,
    product_id: String,
    drawings: Vec<Drawing>,
    updated_at: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LegacyMarket {
    source: String,
    product_id: String,
    drawings: Vec<Drawing>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Conflict {
    id: String,
    created_at: u64,
    source: String,
    product_id: String,
    drawings: Vec<Drawing>,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Snapshot {
    Current {
        version: u8,
        markets: Vec<Market>,
    },
    Legacy {
        version: u8,
        markets: Vec<LegacyMarket>,
        conflicts: Vec<Conflict>,
    },
}

pub(crate) enum Transfer {
    Pull,
    Push,
}

fn valid_market(source: &str, product: &str, drawings: &[Drawing]) -> bool {
    if source == "eastmoney" || matches!(product, "DJIA-INDEX" | "DIA-ETF") {
        return source == "eastmoney"
            && matches!(product, "DJIA-INDEX" | "DIA-ETF")
            && drawings.iter().all(Drawing::valid);
    }
    if source == "bitget" {
        let currency = |code: &str| code.len() == 3 && code.bytes().all(|b| b.is_ascii_uppercase());
        return product
            .strip_suffix("-CFD")
            .and_then(|pair| pair.split_once('-'))
            .is_some_and(|(base, quote)| base != quote && currency(base) && currency(quote))
            && drawings.iter().all(Drawing::valid);
    }
    let alnum = |b: u8| b.is_ascii_uppercase() || b.is_ascii_digit();
    matches!(source, "coinbase" | "bybit" | "gate" | "okx")
        && !product.ends_with("-CFD")
        && product.len() <= 128
        && product.bytes().next().is_some_and(alnum)
        && product
            .bytes()
            .all(|b| alnum(b) || matches!(b, b'.' | b'_' | b'-'))
        && drawings.iter().all(Drawing::valid)
}

fn valid_conflict_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, b)| match index {
            8 | 13 | 18 | 23 => b == b'-',
            14 => b == b'4',
            19 => matches!(b, b'8' | b'9' | b'a' | b'b'),
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        })
}

pub(crate) fn validate_snapshot(content: &str, transfer: Transfer) -> Result<(), String> {
    if content.len() > MAX_CONTENT_BYTES {
        return Err(INVALID_DOCUMENT.into());
    }
    let snapshot: Snapshot = serde_json::from_str(content).map_err(|_| INVALID_DOCUMENT)?;
    let mut seen = HashSet::new();
    let valid = match &snapshot {
        Snapshot::Current {
            version: 2,
            markets,
        } => markets.iter().all(|m| {
            // Zero preserves an unknown legacy edit time. An empty list records deletion.
            m.updated_at <= MAX_TIMESTAMP
                && seen.insert((&m.source, &m.product_id))
                && valid_market(&m.source, &m.product_id, &m.drawings)
        }),
        Snapshot::Legacy {
            version: 1,
            markets,
            conflicts,
        } if matches!(transfer, Transfer::Pull) => {
            let mut ids = HashSet::new();
            markets.iter().all(|m| {
                seen.insert((&m.source, &m.product_id))
                    && valid_market(&m.source, &m.product_id, &m.drawings)
            }) && conflicts.iter().all(|c| {
                valid_conflict_id(&c.id)
                    && ids.insert(&c.id)
                    && c.created_at <= MAX_TIMESTAMP
                    && valid_market(&c.source, &c.product_id, &c.drawings)
            })
        }
        _ => false,
    };
    valid.then_some(()).ok_or_else(|| INVALID_DOCUMENT.into())
}

#[cfg(test)]
mod tests;
