use super::*;
use crate::vault::Vault;
use rustls::{ServerConfig, pki_types::PrivateKeyDer};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    task::JoinHandle,
};
use tokio_rustls::TlsAcceptor;

/// A server with a certificate of its own, as on a customer's network. It repeats the cookie
/// it was sent, so that a test sees what really travelled.
struct Office {
    server: Server,
    calls: Arc<AtomicUsize>,
    running: JoinHandle<()>,
}

#[expect(deprecated)]
async fn office() -> Office {
    let _ = link::client(None);
    let own = rcgen::generate_simple_self_signed(["localhost".to_owned()]).unwrap();
    let key = PrivateKeyDer::try_from(own.signing_key.serialize_der()).unwrap();
    let config = ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(vec![own.cert.der().clone()], key)
        .unwrap();
    let acceptor = TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("https://localhost:{}", listener.local_addr().unwrap().port());
    let calls = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&calls);
    let running = tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let Ok(mut stream) = acceptor.accept(stream).await else { continue };
            let mut request = vec![0; 8192];
            let size = stream.read(&mut request).await.unwrap_or(0);
            count.fetch_add(1, Ordering::Relaxed);
            let reply = reply_to(&String::from_utf8_lossy(&request[..size]));
            let _ = stream.write_all(reply.as_bytes()).await;
            let _ = stream.shutdown().await;
        }
    });
    Office { server: Server { address, certificate: Some(own.cert.pem()) }, calls, running }
}

fn reply_to(request: &str) -> String {
    let path = request.split(' ').nth(1).unwrap_or_default();
    let line = |name: &str| {
        request
            .lines()
            .find_map(|line| line.strip_prefix(&format!("{name}: ")))
            .unwrap_or("none")
            .to_owned()
    };
    let (status, headers, body) = match path {
        "/api/v1/auth/login" => {
            ("200 OK", "set-cookie: __Host-s=amina; Path=/; HttpOnly\r\n", "{}".into())
        }
        "/api/v1/auth/logout" => {
            ("204 No Content", "set-cookie: __Host-s=; Max-Age=0\r\n", String::new())
        }
        "/" => (
            "200 OK",
            "content-type: text/html\r\ncontent-security-policy: default-src 'self'; connect-src 'self'\r\n",
            "<html>".into(),
        ),
        "/missing.js" => ("404 Not Found", "", String::new()),
        _ => (
            "200 OK",
            "content-type: application/json\r\n",
            format!("\"{} {}\"", line("cookie"), line("origin")),
        ),
    };
    format!(
        "HTTP/1.1 {status}\r\nconnection: close\r\ncontent-length: {}\r\n{headers}\r\n{body}",
        body.len()
    )
}

fn proxy(office: &Office, folder: &tempfile::TempDir) -> Proxy {
    let cache = Cache::open(folder.path().into(), Vault::for_tests(1)).unwrap();
    Proxy::new(office.server.clone(), cache).unwrap()
}
async fn ask(proxy: &Proxy, method: Method, path: &str) -> Answer {
    let request = Request::builder()
        .method(method)
        .uri(format!("zaki://localhost{path}"))
        .header("origin", "zaki://localhost")
        .body(Vec::new())
        .unwrap();
    proxy.answer(request).await
}
fn text(answer: &Answer) -> &str {
    std::str::from_utf8(answer.body()).unwrap()
}

#[tokio::test]
async fn keeps_the_session_out_of_the_page_and_through_a_restart() {
    let (office, folder) = (office().await, tempfile::tempdir().unwrap());
    let first = proxy(&office, &folder);
    let login = ask(&first, Method::POST, "/api/v1/auth/login").await;
    assert_eq!(login.status(), 200);
    assert!(login.headers().get(header::SET_COOKIE).is_none());

    let again = proxy(&office, &folder);
    // The server compares an origin with its own address, so the window's must not travel.
    assert_eq!(text(&ask(&again, Method::GET, "/api/v1/me").await), "\"__Host-s=amina none\"");
    office.running.abort();
}

#[tokio::test]
async fn shows_the_last_lists_when_the_server_is_away_and_nothing_else() {
    let (office, folder) = (office().await, tempfile::tempdir().unwrap());
    let proxy = proxy(&office, &folder);
    ask(&proxy, Method::POST, "/api/v1/auth/login").await;
    for path in ["/", "/api/v1/products?limit=50", "/api/v1/payslips"] {
        assert_eq!(ask(&proxy, Method::GET, path).await.status(), 200);
    }
    office.running.abort();
    tokio::time::sleep(Duration::from_millis(50)).await;

    let list = ask(&proxy, Method::GET, "/api/v1/products?limit=50").await;
    assert!(list.headers().contains_key(COPY_OF));
    assert!(text(&list).contains("amina"));
    assert_eq!(text(&ask(&proxy, Method::GET, "/clients/42").await), "<html>");
    for (method, path) in [
        (Method::GET, "/api/v1/products?limit=100"),
        (Method::GET, "/api/v1/payslips"),
        (Method::POST, "/api/v1/products?limit=50"),
    ] {
        let refused = ask(&proxy, method, path).await;
        assert_eq!(refused.status(), 503, "{path}");
        assert!(refused.headers().contains_key(AWAY));
    }
}

#[tokio::test]
async fn opens_during_a_cut_after_a_login_and_nothing_else() {
    let (office, folder) = (office().await, tempfile::tempdir().unwrap());
    ask(&proxy(&office, &folder), Method::POST, "/api/v1/auth/login").await;
    office.running.abort();
    tokio::time::sleep(Duration::from_millis(50)).await;

    let next_morning = proxy(&office, &folder);
    for path in FIRST_CALLS {
        let copy = ask(&next_morning, Method::GET, path).await;
        assert!(copy.headers().contains_key(COPY_OF), "{path}");
    }
}

#[tokio::test]
async fn forgets_the_copy_with_the_person() {
    let (office, folder) = (office().await, tempfile::tempdir().unwrap());
    let proxy = proxy(&office, &folder);
    ask(&proxy, Method::POST, "/api/v1/auth/login").await;
    ask(&proxy, Method::GET, "/api/v1/clients").await;
    ask(&proxy, Method::POST, "/api/v1/auth/logout").await;
    office.running.abort();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(ask(&proxy, Method::GET, "/api/v1/clients").await.status(), 503);
    assert!(std::fs::read_dir(folder.path().join("answers")).unwrap().next().is_none());
}

#[tokio::test]
async fn serves_the_application_with_its_policy_and_no_other_part_of_the_server() {
    let (office, folder) = (office().await, tempfile::tempdir().unwrap());
    let proxy = proxy(&office, &folder);
    let page = ask(&proxy, Method::GET, "/sales/invoices").await;
    let policy = page.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert_eq!(policy, "default-src 'self'; connect-src 'self' ipc: http://ipc.localhost");
    assert_eq!(ask(&proxy, Method::GET, "/missing.js").await.status(), 404);
    let before = office.calls.load(Ordering::Relaxed);
    assert_eq!(ask(&proxy, Method::GET, "/platform/v1/tenants").await.status(), 404);
    assert_eq!(ask(&proxy, Method::POST, "/").await.status(), 404);
    assert_eq!(office.calls.load(Ordering::Relaxed), before);
    office.running.abort();
}

#[tokio::test]
async fn refuses_a_server_that_shows_another_certificate() {
    let (office, other, folder) =
        (office().await, self::office().await, tempfile::tempdir().unwrap());
    let imitated = Office {
        server: Server { certificate: other.server.certificate.clone(), ..office.server.clone() },
        ..office
    };
    let proxy = proxy(&imitated, &folder);
    assert_eq!(ask(&proxy, Method::GET, "/api/v1/me").await.status(), 503);
    assert_eq!(imitated.calls.load(Ordering::Relaxed), 0);
}

#[test]
fn adds_its_own_channel_to_any_policy() {
    assert_eq!(with_own_channel(""), "connect-src 'self' ipc: http://ipc.localhost");
    assert!(with_own_channel("default-src 'none';").starts_with("default-src 'none'; connect-src"));
}
