//! Zaki on an office computer: a window on the customer's server, with the printers and scanners
//! of this desk and an encrypted copy of the last lists. It holds no business rule and never
//! validates anything. See README.md.

mod cache;
mod commands;
mod cookies;
mod error;
mod link;
mod print;
mod proxy;
mod scan;
mod settings;
mod vault;

use error::{Error, Result};
use proxy::Proxy;
use settings::{Scanner, SettingsFile};
use std::sync::{Arc, Mutex, RwLock};
use tauri::{
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder,
    http::{Response, StatusCode},
};
use tauri_plugin_opener::OpenerExt;

const SCHEME: &str = "zaki";
const MAIN: &str = "main";
const FIRST_START: &str = "first-start";

pub struct Desk {
    settings: SettingsFile,
    /// None until a server is chosen.
    proxy: RwLock<Option<Arc<Proxy>>>,
    scanner: Mutex<Option<scan::Listener>>,
}

impl Desk {
    fn proxy(&self) -> Option<Arc<Proxy>> {
        self.proxy.read().expect("proxy").clone()
    }

    fn listen(&self, app: &AppHandle, scanner: Scanner) {
        let app = app.clone();
        let on_scan: scan::OnScan = Arc::new(move |code| {
            let _ = app.emit_to(MAIN, "scan", code);
        });
        let mut current = self.scanner.lock().expect("scanner");
        // The previous one lets go of its port before the next takes it.
        *current = None;
        *current = Some(scan::Listener::start(scanner, on_scan));
    }
}

/// Where the page lives. Windows shows such an address as https://zaki.localhost.
fn home() -> Url {
    let address = if cfg!(windows) { "https://zaki.localhost/" } else { "zaki://localhost/" };
    address.parse().expect("a constant address")
}

/// Not `Url::origin`: under a scheme such as `zaki:`, two origins are never equal.
fn is_at(home: &Url, url: &Url) -> bool {
    url.scheme() == home.scheme()
        && url.host_str() == home.host_str()
        && url.port_or_known_default() == home.port_or_known_default()
}

/// Opens the application of the chosen server, or asks which one it is.
fn open_window(app: &AppHandle) -> Result<()> {
    let desk = app.state::<Desk>();
    let settings = desk.settings.get();
    let Some(server) = settings.server else {
        *desk.proxy.write().expect("proxy") = None;
        WebviewWindowBuilder::new(app, FIRST_START, WebviewUrl::App("index.html".into()))
            .title("Zaki")
            .inner_size(880.0, 640.0)
            .center()
            .build()?;
        return Ok(());
    };
    let folder = app.path().app_local_data_dir()?.join("cache");
    let cache = cache::Cache::open(folder, vault::Vault::open())?;
    *desk.proxy.write().expect("proxy") = Some(Arc::new(Proxy::new(server, cache)?));
    desk.listen(app, settings.devices.scanner);

    let opener = app.clone();
    WebviewWindowBuilder::new(app, MAIN, WebviewUrl::CustomProtocol(home()))
        .title("Zaki")
        .inner_size(1366.0, 768.0)
        .min_inner_size(1024.0, 600.0)
        .maximized(true)
        // F5 and Ctrl+P belong to the application. A page may not leave its own address.
        .on_navigation(move |url| {
            let stays = is_at(&home(), url) || matches!(url.scheme(), "about" | "blob" | "data");
            if !stays && matches!(url.scheme(), "https" | "mailto" | "tel") {
                let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            }
            stays
        })
        .use_https_scheme(true)
        .build()?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        // Two windows on the same copy would overwrite each other's session.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            for window in app.webview_windows().values() {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol(SCHEME, |context, request, responder| {
            // Only the application's window has a server behind it.
            let proxy = Some(context.webview_label())
                .filter(|label| *label == MAIN)
                .and_then(|_| context.app_handle().state::<Desk>().proxy());
            let Some(proxy) = proxy else {
                let mut nothing = Response::new(Vec::new());
                *nothing.status_mut() = StatusCode::NOT_FOUND;
                return responder.respond(nothing);
            };
            tauri::async_runtime::spawn(async move {
                responder.respond(proxy.answer(request).await);
            });
        })
        .invoke_handler(tauri::generate_handler![
            commands::find_server,
            commands::use_server,
            commands::about,
            commands::forget_server,
            commands::printers,
            commands::serial_ports,
            commands::save_devices,
            commands::print_ticket,
            commands::print_pages,
        ])
        .setup(|app| {
            let folder = app.path().app_config_dir()?;
            std::fs::create_dir_all(&folder)?;
            app.manage(Desk {
                settings: SettingsFile::open(folder.join("settings.json")),
                proxy: RwLock::new(None),
                scanner: Mutex::new(None),
            });
            open_window(app.handle()).map_err(|error: Error| error.into())
        })
        .run(tauri::generate_context!())
        .expect("Zaki could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_stays_at_its_own_address() {
        for home in ["zaki://localhost/", "https://zaki.localhost/"] {
            let home: Url = home.parse().unwrap();
            assert!(is_at(&home, &home.join("/sales/invoices?page=2").unwrap()));
            for other in ["https://example.com/", "http://zaki.localhost/", "zaki://other/"] {
                assert!(!is_at(&home, &other.parse().unwrap()), "{other} from {home}");
            }
        }
    }
}
