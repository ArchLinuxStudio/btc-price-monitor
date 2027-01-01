//! One HTTPS pool shared by feeds, WebSocket upgrades, directories and history.
use reqwest::{header, Client};
use std::{sync::Arc, time::Duration};

#[cfg(windows)]
mod windows;

fn build() -> reqwest::Result<Client> {
    let mut headers = header::HeaderMap::new();
    headers.insert(
        header::ACCEPT,
        header::HeaderValue::from_static("application/json"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    Client::builder()
        .http1_only()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .default_headers(headers)
        .user_agent(concat!("CryptoTop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .build()
}

#[derive(Clone)]
pub(super) struct Clients {
    #[cfg(windows)]
    shared: Arc<std::sync::Mutex<windows::Pool>>,
    #[cfg(not(windows))]
    fixed: Arc<Client>,
}

impl Clients {
    pub(super) fn new() -> reqwest::Result<Self> {
        Ok(Self {
            #[cfg(windows)]
            shared: Arc::new(std::sync::Mutex::new(windows::Pool::new()?)),
            #[cfg(not(windows))]
            fixed: Arc::new(build()?),
        })
    }

    /// Pointer identity lets each live feed notice a replacement independently.
    /// Never hold the lock during network I/O or across an await.
    pub(super) fn current(&self) -> Arc<Client> {
        #[cfg(windows)]
        {
            self.shared
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .current()
        }
        #[cfg(not(windows))]
        Arc::clone(&self.fixed)
    }
}
