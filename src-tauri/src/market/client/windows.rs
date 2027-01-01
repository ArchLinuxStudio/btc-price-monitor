//! reqwest snapshots the Windows proxy on Client construction. Login tasks can
//! start before the user's proxy, even if the network itself is already online.
use super::{build, Arc, Client, Duration};
use std::io;
use tokio::time::Instant;
use winreg::{enums::HKEY_CURRENT_USER, RegKey, RegValue};

#[cfg(test)]
mod tests;

const CHECK_INTERVAL: Duration = Duration::from_secs(3);

// Compare only the values used by hyper-util's Windows system proxy matcher.
// Do not log, serialize or parse the proxy address. reqwest still owns routing,
// exclusions, environment precedence and TLS verification.
#[derive(PartialEq)]
enum Proxy {
    Disabled,
    Enabled {
        server: Option<RegValue>,
        bypass: Option<RegValue>,
    },
}

fn optional<T>(value: io::Result<T>) -> io::Result<Option<T>> {
    match value {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        other => other.map(Some),
    }
}

fn settings() -> io::Result<Proxy> {
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")?;
    if optional(key.get_value::<u32, _>("ProxyEnable"))?.unwrap_or_default() == 0 {
        return Ok(Proxy::Disabled);
    }
    // A non-string override must not prevent detection of a server change.
    Ok(Proxy::Enabled {
        server: optional(key.get_raw_value("ProxyServer"))?,
        bypass: optional(key.get_raw_value("ProxyOverride"))?,
    })
}

pub(super) struct Pool {
    client: Arc<Client>,
    proxy: Option<Proxy>,
    next_check: Instant,
}

impl Pool {
    pub(super) fn new() -> reqwest::Result<Self> {
        // Read before construction as well as after it. A change during startup
        // must never label an old client with the new proxy settings.
        let before = settings().ok();
        let client = Arc::new(build()?);
        let proxy = before.filter(|value| settings().as_ref().ok() == Some(value));
        Ok(Self {
            client,
            proxy,
            next_check: Instant::now() + CHECK_INTERVAL,
        })
    }

    pub(super) fn current(&mut self) -> Arc<Client> {
        self.refresh(Instant::now(), settings, build);
        Arc::clone(&self.client)
    }

    fn refresh(
        &mut self,
        now: Instant,
        read: impl Fn() -> io::Result<Proxy>,
        create: impl FnOnce() -> reqwest::Result<Client>,
    ) {
        if now < self.next_check {
            return;
        }
        self.next_check = now + CHECK_INTERVAL;
        let Ok(next) = read() else { return };
        if self.proxy.as_ref() == Some(&next) {
            return;
        }
        // A failed read or rebuild keeps the previous client and baseline.
        // Retry on a later tick, including when the first read at login failed.
        let Ok(client) = create() else { return };
        if read().as_ref().ok() == Some(&next) {
            self.client = Arc::new(client);
            self.proxy = Some(next);
        }
    }
}
