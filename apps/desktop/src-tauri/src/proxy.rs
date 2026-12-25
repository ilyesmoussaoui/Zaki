//! `zaki://localhost`: the application of the customer's server, seen from its window.
//!
//! The page believes it talks to its own origin. Here its calls travel to the server, whose
//! certificate is checked against the one a person accepted, and an encrypted copy is kept so
//! that a cut cable leaves the last lists readable. Nothing is ever validated from that copy.

use crate::{
    cache::{Cache, Shelf},
    cookies::Cookies,
    link,
    settings::Server,
};
use reqwest::Client;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::http::{HeaderMap, HeaderValue, Method, Request, Response, StatusCode, header};

/// Lists that help somebody answer the phone while the server is away. Never payroll, never
/// users, never the figures of the owner.
const READABLE_OFFLINE: [&str; 13] = [
    "me",
    "installation",
    "products",
    "product-families",
    "brands",
    "units",
    "barcodes",
    "price-tiers",
    "price-lists",
    "promotions",
    "clients",
    "warehouses",
    "stock-balances",
];
/// Request headers that mean something to the server.
const SENT: [&str; 7] = [
    "accept",
    "accept-language",
    "content-type",
    "if-none-match",
    "idempotency-key",
    "x-approval",
    "x-dossier-id",
];
/// What the page needs before it can show anything. Login already carries the person, so the page
/// does not ask, and without this a window opened during a cut would have nothing to show.
const FIRST_CALLS: [&str; 2] = ["/api/v1/installation", "/api/v1/me"];
const SIGNALS: &str = "/api/v1/signals";
/// The page's stream is answered in slices, because a window cannot be given an endless answer.
const SIGNALS_SLICE: Duration = Duration::from_secs(25);
/// After a failure the copy answers at once, instead of after another wait for the server.
const REST: Duration = Duration::from_secs(5);
/// Tells the page that this is a copy, and of when.
pub const COPY_OF: &str = "x-zaki-copy-of";
/// Tells the page that no server answered.
pub const AWAY: &str = "x-zaki-server-away";

pub struct Proxy {
    server: Server,
    client: Client,
    cache: Cache,
    cookies: Mutex<Cookies>,
    away_since: Mutex<Option<Instant>>,
    signals: tokio::sync::Mutex<Option<reqwest::Response>>,
    /// Somebody signed in or out, so the stream belongs to the wrong person.
    session_changed: tokio::sync::Notify,
}

type Answer = Response<Vec<u8>>;

fn is_readable_offline(path: &str) -> bool {
    path.strip_prefix("/api/v1/")
        .and_then(|rest| rest.split('/').next())
        .is_some_and(|first| READABLE_OFFLINE.contains(&first))
}

fn answer(status: StatusCode, content_type: &str, body: Vec<u8>) -> Answer {
    let mut response = Response::new(body);
    *response.status_mut() = status;
    if let Ok(value) = HeaderValue::from_str(content_type) {
        response.headers_mut().insert(header::CONTENT_TYPE, value);
    }
    response
}

/// The page may also speak to this application, which the server cannot know.
fn with_own_channel(policy: &str) -> String {
    const CHANNEL: &str = "connect-src 'self' ipc: http://ipc.localhost";
    let kept: Vec<&str> = policy
        .split(';')
        .map(str::trim)
        .filter(|rule| !rule.is_empty() && !rule.starts_with("connect-src"))
        .collect();
    if kept.is_empty() { CHANNEL.into() } else { format!("{}; {CHANNEL}", kept.join("; ")) }
}

impl Proxy {
    pub fn new(server: Server, cache: Cache) -> crate::error::Result<Self> {
        let client = link::client(server.certificate.as_deref())?;
        let cookies = cache
            .session()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .map(|text| Cookies::parse(&text))
            .unwrap_or_default();
        Ok(Self {
            server,
            client,
            cache,
            cookies: Mutex::new(cookies),
            away_since: Mutex::new(None),
            signals: tokio::sync::Mutex::new(None),
            session_changed: tokio::sync::Notify::new(),
        })
    }

    pub fn server(&self) -> &Server {
        &self.server
    }
    pub fn clear(&self) {
        self.cache.clear();
    }

    pub async fn answer(&self, request: Request<Vec<u8>>) -> Answer {
        let path = request.uri().path().to_owned();
        if path == SIGNALS {
            return self.signals().await;
        }
        if path.starts_with("/api/") {
            let session = self.session();
            let changes = request.method() != Method::GET;
            let done = self.call(&path, request).await;
            let now = self.session();
            if changes && !now.is_empty() && now != session {
                self.keep_first_calls().await;
            }
            return done;
        }
        if request.method() != Method::GET
            || path.starts_with("/platform")
            || path.starts_with("/super-admin")
        {
            return answer(StatusCode::NOT_FOUND, "text/plain", Vec::new());
        }
        self.file(&path).await
    }

    async fn keep_first_calls(&self) {
        for path in FIRST_CALLS {
            let mut request = Request::new(Vec::new());
            *request.uri_mut() = tauri::http::Uri::from_static(path);
            self.call(path, request).await;
        }
    }

    fn session(&self) -> String {
        self.cookies.lock().expect("cookies").header()
    }
    fn is_resting(&self) -> bool {
        self.away_since.lock().expect("away").is_some_and(|since| since.elapsed() < REST)
    }
    fn note(&self, reached: bool) {
        *self.away_since.lock().expect("away") = (!reached).then(Instant::now);
    }

    async fn send(
        &self,
        method: Method,
        path_and_query: &str,
        headers: &HeaderMap,
        body: Vec<u8>,
    ) -> reqwest::Result<reqwest::Response> {
        let mut request =
            self.client.request(method, format!("{}{path_and_query}", self.server.address));
        for name in SENT {
            if let Some(value) = headers.get(name) {
                request = request.header(name, value);
            }
        }
        let session = self.session();
        if !session.is_empty() {
            request = request.header(header::COOKIE, session);
        }
        let sent = request.body(body).send().await;
        self.note(sent.is_ok());
        if let Ok(response) = &sent {
            self.take_cookies(response.headers());
        }
        sent
    }

    fn take_cookies(&self, headers: &HeaderMap) {
        let mut cookies = self.cookies.lock().expect("cookies");
        let before = cookies.header();
        let mut changed = false;
        for line in headers.get_all(header::SET_COOKIE) {
            changed |= line.to_str().is_ok_and(|line| cookies.take(line));
        }
        if !changed {
            return;
        }
        self.session_changed.notify_one();
        // Another person, or nobody: what the previous one could read is gone.
        self.cache.forget(&before);
        if let Err(error) = self.cache.save_session(cookies.header().as_bytes()) {
            eprintln!("The session is not kept: {error}");
        }
    }

    async fn call(&self, path: &str, request: Request<Vec<u8>>) -> Answer {
        let (head, body) = request.into_parts();
        let wanted = head.uri.path_and_query().map_or(path, |both| both.as_str()).to_owned();
        let reads = head.method == Method::GET && is_readable_offline(path);
        // The person is the same in each of their companies.
        let dossier = head
            .headers
            .get("x-dossier-id")
            .filter(|_| !FIRST_CALLS.contains(&path))
            .and_then(|value| value.to_str().ok())
            .unwrap_or("");
        let key = format!("{dossier} {wanted}");
        if reads
            && self.is_resting()
            && let Some(copy) = self.copy(&key)
        {
            return copy;
        }
        let sent = self.send(head.method, &wanted, &head.headers, body).await;
        let response = match sent {
            Ok(response) => response,
            Err(_) => return self.copy(&key).filter(|_| reads).unwrap_or_else(away),
        };
        let status = response.status();
        let kept_headers = [
            header::CONTENT_TYPE.as_str(),
            header::CONTENT_DISPOSITION.as_str(),
            header::ETAG.as_str(),
            header::RETRY_AFTER.as_str(),
            "x-entitlements-version",
            "x-request-id",
        ]
        .into_iter()
        .filter_map(|name| Some((name, response.headers().get(name)?.clone())))
        .collect::<Vec<_>>();
        let Ok(body) = response.bytes().await else {
            self.note(false);
            return self.copy(&key).filter(|_| reads).unwrap_or_else(away);
        };
        if status == StatusCode::UNAUTHORIZED {
            self.cache.forget(&self.session());
        }
        if reads && status == StatusCode::OK {
            let shelf = Shelf::Answers { session: &self.session() };
            if let Err(error) = self.cache.put(&shelf, &key, "application/json", &body) {
                eprintln!("No copy is kept: {error}");
            }
        }
        let mut done = Response::new(body.to_vec());
        *done.status_mut() = status;
        for (name, value) in kept_headers {
            done.headers_mut().insert(name, value);
        }
        // The copy above is the only one. The window must not keep another, unencrypted.
        done.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        done
    }

    fn copy(&self, key: &str) -> Option<Answer> {
        let session = self.session();
        let stored = self.cache.get(&Shelf::Answers { session: &session }, key)?;
        let mut copy = answer(StatusCode::OK, &stored.content_type, stored.body);
        copy.headers_mut().insert(COPY_OF, HeaderValue::from(stored.at));
        copy.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        Some(copy)
    }

    /// The application itself. Files with a hash in their name never change; the page that
    /// names them is asked for each time, so a new version arrives with the next start.
    async fn file(&self, path: &str) -> Answer {
        let last = path.rsplit('/').next().unwrap_or_default();
        let key = if last.contains('.') { path } else { "/" };
        let is_fixed = path.contains("/assets/");
        let known = || {
            let stored = self.cache.get(&Shelf::Files, key)?;
            Some(self.page(&stored.content_type, stored.body))
        };
        if (is_fixed || self.is_resting())
            && let Some(file) = known()
        {
            return file;
        }
        let Ok(response) = self.send(Method::GET, key, &HeaderMap::new(), Vec::new()).await else {
            return known().unwrap_or_else(waiting_page);
        };
        let status = response.status();
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_owned();
        let policy = response.headers().get(header::CONTENT_SECURITY_POLICY).cloned();
        let Ok(body) = response.bytes().await else {
            return known().unwrap_or_else(waiting_page);
        };
        if status != StatusCode::OK {
            return if status.is_server_error() && key == "/" {
                known().unwrap_or_else(waiting_page)
            } else {
                answer(status, &content_type, body.to_vec())
            };
        }
        // Kept with its policy, which must hold without the server too.
        let policy = policy.as_ref().and_then(|p| p.to_str().ok()).unwrap_or("default-src 'self'");
        let label = format!("{content_type}\n{policy}");
        if let Err(error) = self.cache.put(&Shelf::Files, key, &label, &body) {
            eprintln!("No copy is kept: {error}");
        }
        self.page(&label, body.to_vec())
    }

    fn page(&self, label: &str, body: Vec<u8>) -> Answer {
        let (content_type, policy) =
            label.split_once('\n').unwrap_or((label, "default-src 'self'"));
        let mut file = answer(StatusCode::OK, content_type, body);
        if let Ok(value) = HeaderValue::from_str(&with_own_channel(policy)) {
            file.headers_mut().insert(header::CONTENT_SECURITY_POLICY, value);
        }
        file
    }

    /// One slice of the server's stream: what arrives first, or nothing after a while. The
    /// page's `EventSource` then asks for the next, as it does after any end of stream.
    async fn signals(&self) -> Answer {
        let mut stream = self.signals.lock().await;
        if stream.is_none() && !self.is_resting() {
            let mut headers = HeaderMap::new();
            headers.insert(header::ACCEPT, HeaderValue::from_static("text/event-stream"));
            *stream = self
                .send(Method::GET, SIGNALS, &headers, Vec::new())
                .await
                .ok()
                .filter(|response| response.status() == StatusCode::OK);
        }
        // Asked again at once while the server is there, and calmly while it is not.
        let mut slice =
            format!("retry: {}\n\n", if stream.is_some() { 50 } else { 10_000 }).into_bytes();
        if let Some(open) = stream.as_mut() {
            tokio::select! {
                () = self.session_changed.notified() => *stream = None,
                events = whole_events(open) => match events {
                    Some(events) => slice.extend(events),
                    None => *stream = None,
                },
                () = tokio::time::sleep(SIGNALS_SLICE) => {}
            }
        }
        answer(StatusCode::OK, "text/event-stream", slice)
    }
}

/// Reads until an event is complete.
async fn whole_events(open: &mut reqwest::Response) -> Option<Vec<u8>> {
    let mut events = Vec::new();
    while !events.ends_with(b"\n\n") {
        events.extend_from_slice(&open.chunk().await.ok()??);
    }
    Some(events)
}

fn away() -> Answer {
    let problem = br#"{"type":"urn:zaki:problem:server.unavailable","status":503,"code":"server.unavailable"}"#;
    let mut response =
        answer(StatusCode::SERVICE_UNAVAILABLE, "application/problem+json", problem.to_vec());
    response.headers_mut().insert(AWAY, HeaderValue::from_static("1"));
    response
}

/// Only on a computer that has never reached its server since the installation.
fn waiting_page() -> Answer {
    let mut page =
        answer(StatusCode::OK, "text/html; charset=utf-8", include_bytes!("waiting.html").to_vec());
    page.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'"),
    );
    page
}

#[cfg(test)]
mod tests;
