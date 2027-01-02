//! Optional coin fundamentals from the selected venue's public asset pages.
//! A contract price, rolling volume or fully diluted value is never a market cap.
use super::{asset_info::AssetInfo, model::Product, rest};
use reqwest::{header::ACCEPT_LANGUAGE, Client, Url};
use serde_json::Value;
use std::time::Duration;

const COINBASE: &str = "https://api.coinbase.com/v2/assets/search";
const OKX_COIN: &str = "https://www.okx.com/priapi/v5/rubik/public/coin-info";
const OKX_DETAIL: &str = "https://www.okx.com/priapi/v3/growth/price/currency-detail";

async fn read(client: &Client, url: Url, language: &str) -> Result<Value, ()> {
    let response = client
        .get(url)
        .header(ACCEPT_LANGUAGE, language)
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|_| ())?;
    if !response.status().is_success() {
        return Err(());
    }
    rest::read_json(response, 512 * 1024)
        .await
        .map_err(|_| ())?
        .ok_or(())
}

fn positive(field: &Value) -> Option<f64> {
    let n = field.as_f64().or_else(|| field.as_str()?.parse().ok())?;
    (n.is_finite() && n > 0.0).then_some(n)
}

fn rank(field: &Value) -> Option<u32> {
    // Unranked entries can carry zero or the Coinbase sentinel 9999999.
    let n = field.as_u64()?;
    (n > 0 && n < 9_999_999).then_some(n as u32)
}

fn plain(field: &Value) -> Option<&str> {
    let s = field.as_str()?.trim();
    (!s.is_empty() && s.len() <= 256 && !s.contains(['<', '>']) && !s.chars().any(char::is_control))
        .then_some(s)
}

/// Only the first short Chinese sentence is suitable for the narrow sidebar.
/// Keep text inside ordinary OKX glossary links and discard unfamiliar markup.
fn introduction(field: &Value) -> Option<String> {
    let raw = field.as_str()?.trim_start();
    let mut text = raw.strip_prefix("<p>").unwrap_or(raw);
    let mut out = String::new();
    let mut linked = false;
    while !text.is_empty() && out.len() < 480 {
        if let Some(link) = text.strip_prefix("<a href=\"/zh-hans/") {
            let (path, rest) = link.split_once("\">")?;
            if linked || path.contains(['"', '<', '>']) {
                return None;
            }
            linked = true;
            text = rest;
        } else if let Some(rest) = text.strip_prefix("</a>") {
            if !linked {
                return None;
            }
            linked = false;
            text = rest;
        } else {
            let c = text.chars().next()?;
            if c.is_control()
                || matches!(c, '<' | '>' | '&' | '\u{200b}'..='\u{200f}'
                | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            {
                return None;
            }
            out.push(c);
            if c == '。' {
                break;
            }
            text = &text[c.len_utf8()..];
        }
    }
    let out = out.trim();
    if linked
        || !out.ends_with('。')
        || out.chars().count() > 160
        || !out.contains(['是', '为', '于'])
        || out.contains("://")
        || [
            "欧易",
            "立即",
            "点击",
            "注册",
            "买入",
            "购买",
            "限时",
            "奖励",
            "返佣",
            "领先",
            "全球首",
            "最大",
            "最佳",
            "最广",
        ]
        .iter()
        .any(|word| out.contains(word))
    {
        return None;
    }
    Some(out.to_owned())
}

fn coinbase(payload: &Value, base: &str) -> Result<Option<AssetInfo>, ()> {
    // The search can return unrelated text matches and multiple assets with
    // the same symbol. Only an unambiguous Coinbase-listed USD result qualifies.
    let rows = payload["data"].as_array().ok_or(())?;
    let mut matches = rows.iter().filter(|row| {
        row["listed"] == true
            && row["symbol"] == base
            && row["base"] == base
            && row["currency"] == "USD"
    });
    let Some(row) = matches.next() else {
        return Ok(None);
    };
    if matches.next().is_some() {
        return Ok(None);
    }
    let info = AssetInfo {
        source: "Coinbase",
        market_cap_usd: positive(&row["market_cap"]),
        circulating_supply: positive(&row["circulating_supply"]),
        // Coinbase describes its popularity rank as relative market cap
        // among tradable assets. It is not a global ranking.
        rank: rank(&row["rank"]),
        name: plain(&row["name"]).map(str::to_owned),
        // latest_price.timestamp timestamps a price, not these statistics.
        ..Default::default()
    };
    Ok(with_stats(info))
}

fn with_stats(info: AssetInfo) -> Option<AssetInfo> {
    (info.market_cap_usd.is_some() || info.circulating_supply.is_some() || info.rank.is_some())
        .then_some(info)
}

fn okx_coin(payload: &Value, base: &str) -> Result<Option<AssetInfo>, ()> {
    match payload["code"].as_str() {
        Some("51012") => return Ok(None),
        Some("0") => {}
        _ => return Err(()),
    }
    let coin = &payload["data"];
    if coin["name"].as_str().ok_or(())? != base {
        return Ok(None);
    }
    Ok(Some(AssetInfo {
        source: "OKX",
        name: plain(&coin["fullName"]).map(str::to_owned),
        rank: rank(&coin["marketCapRank"]),
        circulating_supply: positive(&coin["flowTotal"]),
        // OKX also reports maxSup for uncapped assets such as ETH, where
        // it tracks current supply. Do not present that value as a fixed cap.
        ..Default::default()
    }))
}

fn apply_okx_detail(info: &mut AssetInfo, payload: &Value, base: &str) -> Result<(), ()> {
    match payload["code"].as_i64() {
        Some(3901) => return Ok(()), // No price page for this coin.
        Some(0) => {}
        _ => return Err(()),
    }
    let detail = &payload["data"];
    let token = &detail["tokenInfo"];
    // The same website can also return a DEX token with an identical symbol.
    if detail["pageType"].as_str().ok_or(())? != "LISTED"
        || token["tokenSymbol"] != base
        || token["instId"]
            .as_str()
            .and_then(|id| id.strip_suffix("-USDT"))
            != Some(base)
    {
        return Ok(());
    }
    let market = &detail["marketInfo"];
    info.market_cap_usd = positive(&market["marketCap"]);
    info.circulating_supply = positive(&market["circulatingSupply"]).or(info.circulating_supply);
    info.description = introduction(&token["introduceSeo"]);
    if let Some(name) = plain(&token["fullName"]) {
        info.name = Some(name.to_owned());
    }
    Ok(())
}

async fn okx(client: &Client, base: &str) -> Result<Option<AssetInfo>, ()> {
    // Read the English asset name used in OKX's own price page URLs.
    let url = Url::parse_with_params(OKX_COIN, [("ccy", base)]).map_err(|_| ())?;
    let coin = read(client, url, "en-US").await?;
    let Some(mut info) = okx_coin(&coin, base)? else {
        return Ok(None);
    };
    if let Some(name) = &info.name {
        let full_name = name
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("-")
            .to_ascii_lowercase();
        let url = Url::parse_with_params(
            OKX_DETAIL,
            [
                ("symbol", base.to_ascii_lowercase().as_str()),
                ("fullSymbolName", &full_name),
                ("slug", ""),
                ("fiatCurrency", "USD"),
                ("marketFiat", "USD"),
            ],
        )
        .map_err(|_| ())?;
        let detail = read(client, url, "zh-CN").await?;
        apply_okx_detail(&mut info, &detail, base)?;
    }
    Ok(with_stats(info))
}

pub(super) async fn fetch(client: &Client, product: &Product) -> Result<Option<AssetInfo>, ()> {
    match product.venue.as_deref() {
        Some("coinbase") => {
            let base = product.id.strip_suffix("-USD").ok_or(())?;
            let url = Url::parse_with_params(
                COINBASE,
                [
                    ("query", base),
                    ("base", "USD"),
                    ("filter", "listed"),
                    ("limit", "100"),
                ],
            )
            .map_err(|_| ())?;
            coinbase(&read(client, url, "en-US").await?, base)
        }
        Some("okx") => {
            let Some(base) = product
                .id
                .strip_suffix("-USDT")
                .or_else(|| product.id.strip_suffix("-USDT-CRYPTO-PERP"))
            else {
                return Ok(None);
            };
            okx(client, base).await
        }
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn coinbase_requires_a_unique_listed_exact_usd_match() {
        let row = json!({
            "symbol":"ABC", "base":"ABC", "listed":true, "currency":"USD", "name":"Asset",
            "market_cap":"200.125", "circulating_supply":"50", "rank":37,
            "latest_price":{"timestamp":"2027-01-01T11:45:00Z"}
        });
        let mut others = vec![];
        for (key, value) in [
            ("listed", json!(false)),
            ("currency", json!("USDT")),
            ("symbol", json!("XABC")),
            ("base", json!("ABC2")),
        ] {
            let mut other = row.clone();
            other[key] = value;
            others.push(other);
        }
        assert!(coinbase(&json!({"data":others}), "ABC").unwrap().is_none());
        others.push(row.clone());
        let info = coinbase(&json!({"data":others}), "ABC").unwrap().unwrap();
        assert_eq!(info.market_cap_usd, Some(200.125));
        assert_eq!(info.circulating_supply, Some(50.0));
        assert_eq!(info.rank, Some(37));
        assert_eq!(info.as_of, None);
        others.push(row);
        assert!(coinbase(&json!({"data":others}), "ABC").unwrap().is_none());
        assert!(coinbase(&json!({"error":"unavailable"}), "ABC").is_err());
    }

    #[test]
    fn okx_validates_both_responses_and_never_uses_fdv_or_a_dex_namesake() {
        let coin = json!({"code":"0","data":{
            "name":"ETH","fullName":"Ethereum","marketCapRank":2,"flowTotal":"121",
            "maxSup":121,"fdvCoingecko":999,"maxSupMar":1000
        }});
        assert!(okx_coin(&coin, "WETH").unwrap().is_none());
        assert!(okx_coin(&json!({"code":"51012"}), "XYZ").unwrap().is_none());
        let mut info = okx_coin(&coin, "ETH").unwrap().unwrap();
        assert_eq!(info.market_cap_usd, None);
        assert_eq!(info.circulating_supply, Some(121.0));
        assert_eq!(info.rank, Some(2));
        let mut page = json!({"code":0,"data":{
            "pageType":"DEX","tokenInfo":{"tokenSymbol":"ETH","instId":"ETH-USDT","fullName":"以太坊"},
            "marketInfo":{"marketCap":"504.5","circulatingSupply":"122"}
        }});
        apply_okx_detail(&mut info, &page, "ETH").unwrap();
        assert_eq!(info.market_cap_usd, None);
        page["data"]["pageType"] = json!("LISTED");
        page["data"]["tokenInfo"]["instId"] = json!("ETH-USDT-SWAP");
        apply_okx_detail(&mut info, &page, "ETH").unwrap();
        assert_eq!(info.market_cap_usd, None);
        page["data"]["tokenInfo"]["instId"] = json!("ETH-USDT");
        apply_okx_detail(&mut info, &page, "ETH").unwrap();
        assert_eq!(info.market_cap_usd, Some(504.5));
        assert_eq!(info.circulating_supply, Some(122.0));
        assert_eq!(info.name.as_deref(), Some("以太坊"));
        assert!(apply_okx_detail(&mut info, &json!({"code":50011}), "ETH").is_err());
    }

    #[test]
    fn chinese_introductions_keep_only_brief_plain_text() {
        let field =
            json!("<p>ABC 是 <a href=\"/zh-hans/learn/abc\">协议</a>的原生代币。更多介绍。</p>");
        assert_eq!(
            introduction(&field).as_deref(),
            Some("ABC 是 协议的原生代币。")
        );
        assert_eq!(
            introduction(&json!("这是简介。后续内容。")).as_deref(),
            Some("这是简介。")
        );
        for field in [
            json!("<script>这是一段脚本。</script>"),
            json!("<p>这是<a href=\"https://example.com\">链接</a>。</p>"),
            json!("这是立即注册的奖励。"),
            json!("This is a token."),
            json!("这是一个没有句号的片段"),
            json!("这是&#123;。"),
            json!(format!("这是{}。", "长".repeat(160))),
        ] {
            assert!(introduction(&field).is_none());
        }
    }

    #[test]
    fn invalid_and_placeholder_values_are_omitted() {
        for value in [
            json!(0),
            json!(-1),
            json!("NaN"),
            json!("1e999"),
            Value::Null,
        ] {
            assert_eq!(positive(&value), None);
        }
        assert_eq!(rank(&json!(9999999)), None);
        assert_eq!(rank(&json!(0)), None);
        assert_eq!(plain(&json!("<html>")), None);
        assert!(with_stats(AssetInfo::default()).is_none());
    }

    #[tokio::test]
    #[ignore = "requires public Coinbase and OKX asset data"]
    async fn live_crypto_info() {
        let client = crate::market::Market::new().unwrap().clients.current();
        for value in [
            json!({"venue":"coinbase","id":"BTC-USD","symbol":"BTC"}),
            json!({"venue":"okx","id":"BTC-USDT-CRYPTO-PERP","symbol":"BTC.P",
                "marketType":"perpetual","assetClass":"crypto","quoteCurrency":"USDT",
                "okxSymbol":"BTC-USDT-SWAP"}),
            json!({"venue":"okx","id":"ETH-USDT","symbol":"ETH/USDT",
                "marketType":"spot","assetClass":"crypto","quoteCurrency":"USDT",
                "okxSymbol":"ETH-USDT"}),
        ] {
            let product: Product = serde_json::from_value(value).unwrap();
            assert!(product
                .instrument(product.venue.as_deref().unwrap())
                .is_some());
            let info = fetch(&client, &product).await.unwrap().unwrap();
            println!("{} {info:?}", product.id);
            assert!(info.market_cap_usd.is_some());
            assert!(info.circulating_supply.is_some());
        }
    }
}
