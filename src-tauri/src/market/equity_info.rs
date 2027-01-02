//! Delayed market capitalization of the US-listed underlying. This endpoint
//! never supplies a price, daily open or a candle for a perpetual.
use super::{asset_info::AssetInfo, model::Product, now_ms, rest, DAY};
use reqwest::Client;
use serde_json::Value;
use std::time::Duration;

const ENDPOINT: &str =
    "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields=f12,f13,f14,f20,f124";
const PROFILE: &str = "https://datacenter.eastmoney.com/securities/api/data/v1/get";

// 2027-01-01: checked the three exchanges' equity directories against issuer
// identities, Nasdaq Trader's nasdaqtraded.txt and Eastmoney's exact f13/f12
// pairs (105 Nasdaq, 106 NYSE). Never infer eligibility from a US ticker
// alone: e.g. Gate ANTA is ANTA Sports, while Bybit ANTA is Antalpha.
fn listing(product: &Product) -> Option<(u16, &str)> {
    let venue = product.venue.as_deref()?;
    let wire = product.instrument(venue)?;
    let ticker = product.id.strip_suffix("-USDT-PERP")?;
    if venue == "bybit" {
        // Bybit reports underlyingTicker and the contract symbol separately.
        let contract = match ticker {
            "AMD" => "AMDSTOCK",
            "APP" => "APPSTOCK",
            "BB" => "BBX",
            "BRK.B" => "BRKB",
            "C" => "CSTOCK",
            "CAT" => "CATSTOCK",
            "CVX" => "CVXSTOCK",
            "FORM" => "FORMSTOCK",
            "GME" => "GMESTOCK",
            "MDT" => "MDTSTOCK",
            "NIO" => "NIOSTOCK",
            "NOK" => "NOKIA",
            "NU" => "NUSTOCK",
            "PENG" => "PENGSTOCK",
            "QNT" => "QNTX",
            "STX" => "STXX",
            "TGT" => "TGTSTOCK",
            "USDE" => "USDEX",
            "VRTX" => "VRTXSTOCK",
            "WEN" => "WENSTOCK",
            _ => ticker,
        };
        if wire.strip_suffix("USDT") != Some(contract) {
            return None;
        }
    }
    let market = match (venue, ticker) {
        ("bybit", "BRK.B") | ("gate" | "okx", "BRKB") => return Some((106, "BRK_B")),
        ("gate", "QNTX") => return Some((105, "QNT")),
        ("gate", "USDEX") => return Some((105, "USDE")),
        ("okx", "ANTHROPIC") => return Some((105, "ANT")),
        ("okx", "CATERPILLAR") => return Some((106, "CAT")),
        (
            "bybit",
            "ANTA" | "BNC" | "BTDR" | "FORM" | "FUTU" | "MNST" | "NTSK" | "QBTS" | "STX" | "USDE",
        ) => 105,
        (
            "bybit" | "gate",
            "AAL" | "AKAM" | "ANT" | "BIIB" | "BKNG" | "CIFR" | "CLSK" | "CORZ" | "DUOL" | "EBAY"
            | "FISV" | "FTNT" | "GLXY" | "GRAL" | "LULU" | "MXL" | "NXPI" | "REGN" | "SDGR"
            | "SMTC" | "VKTX" | "VRTX" | "XP" | "ZS",
        ) => 105,
        (
            "bybit" | "gate" | "okx",
            "AAOI" | "AAPL" | "ADBE" | "ADI" | "AGPU" | "ALAB" | "AMAT" | "AMD" | "AMGN" | "AMZN"
            | "APLD" | "APP" | "ARM" | "ASML" | "ASTS" | "AVGO" | "AXTI" | "BILI" | "BOT" | "BSP"
            | "CBRS" | "CEG" | "CGNX" | "COIN" | "COST" | "CRDO" | "CRML" | "CRWV" | "CSCO"
            | "CYPH" | "DDOG" | "DJT" | "DKNG" | "FLNC" | "GILD" | "GOOGL" | "GPRO" | "GTLB"
            | "HOOD" | "HUT" | "IBKR" | "ILMN" | "INTC" | "INTU" | "IREN" | "ISRG" | "JD" | "KLAC"
            | "LI" | "LITE" | "LRCX" | "MARA" | "MDB" | "MELI" | "META" | "MPWR" | "MRNA" | "MRVL"
            | "MSFT" | "MSTR" | "MU" | "NBIS" | "NFLX" | "NVDA" | "OKTA" | "ONDS" | "OUST" | "PANW"
            | "PDD" | "PENG" | "PEP" | "PLTR" | "PURR" | "PYPL" | "QCOM" | "RIVN" | "RKLB" | "RUM"
            | "SHAZ" | "SHOP" | "SKHY" | "SMCI" | "SNDK" | "SNPS" | "SOFI" | "SPCX" | "TEAM"
            | "TEM" | "TER" | "TSEM" | "TSLA" | "TTMI" | "TTWO" | "TWST" | "TXN" | "USAR" | "WDC"
            | "WEN" | "WMT" | "ZM",
        ) => 105,
        ("bybit" | "okx", "AEHR" | "CRWD" | "FLY" | "FWDI" | "ON" | "POET" | "QNT" | "RIOT") => 105,
        (
            "gate",
            "ABNB" | "ADSK" | "AMKR" | "CMCSA" | "CSX" | "FOXA" | "FRHC" | "FSLR" | "GFS" | "HLT"
            | "KMB" | "LIN" | "MAR" | "MCHP" | "NXT" | "PAYP" | "SBUX" | "TMUS",
        ) => 105,
        ("gate" | "okx", "BIDU" | "LUNR" | "VICR") => 105,
        ("okx", "SIMO") => 105,
        ("bybit", "C" | "CVX" | "KR" | "MA" | "TGT") => 106,
        (
            "bybit" | "gate",
            "ANET" | "AXP" | "BA" | "BABA" | "CAT" | "ETN" | "FN" | "HD" | "LMT" | "MDT" | "MO"
            | "NU" | "PATH" | "PBR" | "PG" | "RBLX" | "SPOT" | "STM" | "TJX" | "TMO" | "UBER"
            | "VIST" | "YPF",
        ) => 106,
        (
            "bybit" | "gate" | "okx",
            "ABBV" | "ACN" | "BAC" | "BE" | "BMNR" | "BX" | "CIEN" | "COHR" | "CRCL" | "CRM"
            | "CVNA" | "DELL" | "DIS" | "EQT" | "GE" | "GEV" | "GLW" | "GME" | "GS" | "HIMS"
            | "HPE" | "IBM" | "INFQ" | "IONQ" | "JNJ" | "JPM" | "KO" | "LLY" | "MCD" | "MP" | "MRK"
            | "NET" | "NIO" | "NKE" | "NOK" | "NOW" | "NVO" | "OKLO" | "ORCL" | "OXY" | "PFE"
            | "RDDT" | "RDW" | "SECZ" | "SMR" | "SNOW" | "SONY" | "TSM" | "UMC" | "UNH" | "V"
            | "VRT" | "VST" | "XOM",
        ) => 106,
        ("bybit" | "okx", "AMC" | "BB") => 106,
        (
            "gate",
            "ALB" | "APD" | "APH" | "ASX" | "BHP" | "BLSH" | "BSX" | "BTGO" | "BUD" | "BWXT"
            | "CARR" | "CCJ" | "CCL" | "CLS" | "CMI" | "COF" | "COP" | "CPNG" | "CVS" | "DHR"
            | "FCX" | "FIX" | "GD" | "GNRC" | "HSBC" | "ITUB" | "JCI" | "JMKE" | "LEN" | "LNG"
            | "MS" | "MSCI" | "MUFG" | "NEE" | "NEM" | "NOC" | "RIO" | "RTX" | "SCHW" | "SO"
            | "SYK" | "TFC" | "TM" | "VALE" | "VLO" | "VZ" | "WFC",
        ) => 106,
        ("gate" | "okx", "ROK" | "TWLO") => 106,
        ("okx", "OSCR") => 106,
        _ => return None,
    };
    Some((market, ticker))
}

fn parse(body: &Value, market: u16, ticker: &str, now: i64) -> Option<AssetInfo> {
    let data = &body["data"];
    let [row] = data["diff"].as_array()?.as_slice() else {
        return None;
    };
    if body["rc"] != 0 || data["total"] != 1 || row["f12"] != ticker || row["f13"] != market {
        return None;
    }

    // f20 is total market value in the listing's currency (USD for this
    // allowlist), not f21's float. f124 is the delayed quote time in seconds.
    let cap = row["f20"].as_f64()?;
    let as_of = row["f124"].as_i64()?.checked_mul(1_000)?;
    // A recent close remains a useful dated reference across holidays.
    if !cap.is_finite() || cap <= 0.0 || !(now - 7 * DAY..=now).contains(&as_of) {
        return None;
    }
    let name = row["f14"].as_str()?.trim();
    if name.is_empty() || name == "-" || name.len() > 160 || name.chars().any(char::is_control) {
        return None;
    }
    Some(AssetInfo {
        source: "东方财富·延时",
        market_cap_usd: Some(cap),
        as_of: Some(as_of),
        name: Some(name.to_owned()),
        ..Default::default()
    })
}

async fn market_cap(client: &Client, market: u16, ticker: &str) -> Result<AssetInfo, ()> {
    let request = || {
        client
            .get(ENDPOINT)
            .query(&[("secids", format!("{market}.{ticker}"))])
            .timeout(Duration::from_secs(5))
            .send()
    };
    // Eastmoney can drop the connection before sending any response. Retry
    // that transport failure once, never a timeout or an HTTP rejection.
    let response = match request().await {
        Ok(response) => response,
        Err(error) if error.is_request() && !error.is_timeout() && !error.is_connect() => {
            tokio::time::sleep(Duration::from_millis(400)).await;
            request().await.map_err(|_| ())?
        }
        Err(_) => return Err(()),
    };
    if !response.status().is_success() {
        return Err(());
    }
    let body = rest::read_json(response, 16 * 1024)
        .await
        .map_err(|_| ())?
        .ok_or(())?;
    parse(&body, market, ticker, now_ms()).ok_or(())
}

fn readable(text: &str) -> bool {
    !text.contains(['<', '>', '&'])
        && !text.contains("://")
        && !text.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

// The US company directory has its own exchange suffixes. Never accept the
// first search result based only on a name or a matching ticker.
fn apply_profile(info: &mut AssetInfo, data: &Value, market: u16, ticker: &str) {
    let suffix = match market {
        105 => "O",
        106 => "N",
        _ => return,
    };
    let Some([row]) = data["result"]["data"].as_array().map(Vec::as_slice) else {
        return;
    };
    if data["success"] != true
        || data["result"]["count"] != 1
        || row["SECUCODE"] != format!("{ticker}.{suffix}")
        || row["SECURITY_CODE"] != ticker
    {
        return;
    }
    info.industry = row["BELONG_INDUSTRY"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "-" && s.chars().count() <= 36 && readable(s))
        .map(str::to_owned);
    // Skip incorporation histories, promotions and incomplete text. Keep at
    // most one short business sentence when a local Chinese summary is absent.
    let Some(text) = row["ORG_PROFILE"].as_str() else {
        return;
    };
    info.description = text
        .split_inclusive('。')
        .map(str::trim)
        .find(|s| {
            s.ends_with('。')
                && (10..=120).contains(&s.chars().count())
                && readable(s)
                && [
                    "提供",
                    "生产",
                    "设计",
                    "制造",
                    "研发",
                    "开发",
                    "销售",
                    "经营",
                    "从事",
                    "业务包括",
                    "专注于",
                    "运营",
                ]
                .iter()
                .any(|w| s.contains(w))
                && ![
                    "注册",
                    "成立",
                    "并购",
                    "领先",
                    "唯一",
                    "最大",
                    "最佳",
                    "领导者",
                    "第一",
                    "卓越",
                    "此外",
                    "其中",
                ]
                .iter()
                .any(|w| s.contains(w))
        })
        .map(str::to_owned);
}

async fn company_profile(client: &Client, ticker: &str) -> Option<Value> {
    let response = client
        .get(PROFILE)
        .query(&[
            ("reportName", "RPT_USF10_INFO_ORGPROFILE"),
            (
                "columns",
                "SECUCODE,SECURITY_CODE,BELONG_INDUSTRY,ORG_PROFILE",
            ),
            ("filter", &format!("(SECURITY_CODE=\"{ticker}\")")),
            ("source", "SECURITIES"),
            ("client", "PC"),
        ])
        .timeout(Duration::from_secs(3))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    rest::read_json(response, 64 * 1024).await.ok().flatten()
}

pub(super) async fn fetch(
    client: &Client,
    product: &Product,
    include_profile: bool,
) -> Result<Option<AssetInfo>, ()> {
    let Some((market, ticker)) = listing(product) else {
        return Ok(None);
    };
    let (cap, profile) = tokio::join!(market_cap(client, market, ticker), async {
        if include_profile {
            company_profile(client, ticker).await
        } else {
            None
        }
    });
    let mut info = cap?;
    if let Some(data) = profile {
        apply_profile(&mut info, &data, market, ticker);
    }
    Ok(Some(info))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn equity(venue: &str, ticker: &str, contract: &str) -> Product {
        let mut p = Product {
            id: format!("{ticker}-USDT-PERP"),
            symbol: format!("{ticker}.P"),
            venue: Some(venue.into()),
            asset_class: Some("equity".into()),
            market_type: Some("perpetual".into()),
            quote_currency: Some("USDT".into()),
            ..Default::default()
        };
        match venue {
            "gate" => p.gate_symbol = Some(contract.into()),
            "okx" => p.okx_symbol = Some(contract.into()),
            "bybit" => p.bybit_symbol = Some(contract.into()),
            _ => unreachable!(),
        }
        p
    }

    #[test]
    fn exact_listings_and_aliases_exclude_collisions_and_funds() {
        for (venue, ticker, wire, expected) in [
            ("bybit", "NVDA", "NVDAUSDT", Some((105, "NVDA"))),
            ("gate", "NVDA", "NVDA_USDT", Some((105, "NVDA"))),
            ("okx", "NVDA", "NVDA-USDT-SWAP", Some((105, "NVDA"))),
            ("bybit", "AMD", "AMDSTOCKUSDT", Some((105, "AMD"))),
            ("bybit", "AMD", "AMDUSDT", None),
            ("bybit", "AAPL", "TSLAUSDT", None),
            ("bybit", "BRK.B", "BRKBUSDT", Some((106, "BRK_B"))),
            ("okx", "BRKB", "BRKB-USDT-SWAP", Some((106, "BRK_B"))),
            ("bybit", "ANTA", "ANTAUSDT", Some((105, "ANTA"))),
            ("gate", "ANTA", "ANTA_USDT", None),
            ("gate", "BYD", "BYD_USDT", None),
            ("gate", "QQQ", "QQQ_USDT", None),
            ("okx", "US500", "US500-USDT-SWAP", None),
            ("okx", "TSLA", "TSLL-USDT-SWAP", None),
        ] {
            assert_eq!(listing(&equity(venue, ticker, wire)), expected, "{wire}");
        }
    }

    fn fixture() -> Value {
        json!({"rc":0, "data":{"total":1, "diff":[
            {"f12":"NVDA","f13":105,"f14":"英伟达","f20":3_236_400_000_000_i64,"f21":123,"f124":1798750800}
        ]}})
    }

    #[test]
    fn direct_usd_cap_stays_dated_over_a_long_weekend() {
        let close = 1_798_750_800_000;
        let result = parse(&fixture(), 105, "NVDA", close + 4 * DAY).unwrap();
        assert_eq!(result.market_cap_usd, Some(3_236_400_000_000.0));
        assert_eq!(result.as_of, Some(close));
        assert_eq!(result.name.as_deref(), Some("英伟达"));
        assert!(result.circulating_supply.is_none());
        assert!(parse(&fixture(), 105, "NVDA", close + 8 * DAY).is_none());
        assert!(parse(&fixture(), 105, "NVDA", close - 1).is_none());
    }

    #[test]
    fn reject_wrong_issuer_duplicate_or_malformed_data() {
        let parse_nvda = |body: &Value| parse(body, 105, "NVDA", 1_798_750_800_000);
        for (key, bad) in [
            ("f12", json!("AAPL")),
            ("f13", json!(106)),
            ("f14", json!("-")),
            ("f20", json!("-")),
            ("f20", json!(0)),
            ("f20", json!(-1)),
            ("f124", json!(i64::MAX)),
            ("f124", json!(null)),
        ] {
            let mut body = fixture();
            body["data"]["diff"][0][key] = bad;
            assert!(parse_nvda(&body).is_none(), "{key}");
        }
        let mut body = fixture();
        body["rc"] = json!(1);
        assert!(parse_nvda(&body).is_none());
        body["rc"] = json!(0);
        body["data"]["diff"]
            .as_array_mut()
            .unwrap()
            .push(fixture()["data"]["diff"][0].clone());
        assert!(parse_nvda(&body).is_none());
    }

    #[test]
    fn profile_checks_the_exchange_and_limits_business_text() {
        let mut body = json!({"success":true,"result":{"count":1,"data":[{
            "SECUCODE":"BA.N","SECURITY_CODE":"BA","BELONG_INDUSTRY":"航天航空与国防",
            "ORG_PROFILE":"公司成立于某年。该公司是全球领先的制造商。公司设计和制造商用飞机。公司还提供后续服务。"
        }]}});
        let mut info = AssetInfo::default();
        apply_profile(&mut info, &body, 105, "BA");
        apply_profile(&mut info, &body, 106, "AXP");
        assert!(info.industry.is_none() && info.description.is_none());
        apply_profile(&mut info, &body, 106, "BA");
        assert_eq!(info.industry.as_deref(), Some("航天航空与国防"));
        assert_eq!(
            info.description.as_deref(),
            Some("公司设计和制造商用飞机。")
        );
        body["result"]["data"][0]["ORG_PROFILE"] = json!("<a>点击查看公司生产业务</a>。");
        apply_profile(&mut info, &body, 106, "BA");
        assert!(info.description.is_none());
    }

    #[tokio::test]
    #[ignore = "requires the Eastmoney public website"]
    async fn live_equity_market_caps() {
        let client = crate::market::Market::new().unwrap().clients.current();
        for (venue, ticker, wire) in [
            ("bybit", "NVDA", "NVDAUSDT"),
            ("gate", "TSLA", "TSLA_USDT"),
            ("okx", "AAPL", "AAPL-USDT-SWAP"),
            ("bybit", "MSFT", "MSFTUSDT"),
            ("gate", "BRKB", "BRKB_USDT"),
            ("gate", "BA", "BA_USDT"),
        ] {
            let info = fetch(&client, &equity(venue, ticker, wire), ticker == "BA")
                .await
                .unwrap()
                .unwrap();
            println!("{ticker} {info:?}");
            assert!(info.market_cap_usd.is_some_and(|cap| cap > 0.0));
            assert!(info.as_of.is_some());
            if ticker == "BA" {
                assert!(info.industry.is_some() && info.description.is_some());
            }
        }
    }
}
