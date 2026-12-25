//! What a page may ask of this computer. Each command also needs a line in `capabilities/`.

use crate::{
    Desk, FIRST_START, MAIN,
    error::{Error, Result},
    link::{self, Found},
    open_window,
    print::{self, Printer},
    scan,
    settings::Devices,
};
use serde::Serialize;
use tauri::{
    AppHandle, Manager, State, command,
    ipc::{InvokeBody, Request},
};

#[command]
pub async fn find_server(address: String) -> Result<Found> {
    link::find(&address).await
}

/// `fingerprint` is the one the person saw. The server is asked again, so what is trusted is
/// what was shown, and not what somebody else answers a minute later.
#[command]
pub async fn use_server(
    app: AppHandle,
    desk: State<'_, Desk>,
    address: String,
    fingerprint: Option<String>,
) -> Result<()> {
    let found = link::find(&address).await?;
    if found.fingerprint != fingerprint {
        return Err(Error::CertificateUnknown);
    }
    desk.settings.change(|settings| settings.server = Some(found.server))?;
    replace_window(&app, FIRST_START)
}

#[derive(Serialize)]
pub struct About {
    version: &'static str,
    server: String,
    devices: Devices,
}

#[command]
pub fn about(desk: State<'_, Desk>) -> About {
    About {
        version: env!("CARGO_PKG_VERSION"),
        server: desk.proxy().map(|proxy| proxy.server().address.clone()).unwrap_or_default(),
        devices: desk.settings.get().devices,
    }
}

/// Back to the first page. The copy and the session go; printers and scanner stay.
#[command]
pub async fn forget_server(app: AppHandle, desk: State<'_, Desk>) -> Result<()> {
    if let Some(proxy) = desk.proxy() {
        proxy.clear();
    }
    desk.settings.change(|settings| settings.server = None)?;
    replace_window(&app, MAIN)
}

fn replace_window(app: &AppHandle, old: &str) -> Result<()> {
    let previous = app.get_webview_window(old);
    // Open first: without any window the application would end.
    open_window(app)?;
    if let Some(window) = previous {
        window.close()?;
    }
    Ok(())
}

#[command]
pub async fn printers() -> Result<Vec<Printer>> {
    print::printers().await
}

#[command]
pub fn serial_ports() -> Vec<scan::Port> {
    scan::ports()
}

#[command]
pub fn save_devices(app: AppHandle, desk: State<'_, Desk>, devices: Devices) -> Result<()> {
    let before = desk.settings.get().devices.scanner;
    let after = desk.settings.change(|settings| settings.devices = devices)?.devices.scanner;
    if before != after {
        desk.listen(&app, after);
    }
    Ok(())
}

/// The body is the ticket itself, in the printer's own language.
#[command]
pub async fn print_ticket(desk: State<'_, Desk>, request: Request<'_>) -> Result<()> {
    let bytes = body_of(&request)?;
    let printer = desk.settings.get().devices.ticket_printer.ok_or(Error::PrinterNotChosen)?;
    print::send_raw(printer.target, bytes).await
}

/// The body is a PDF. The header `copies` says how many.
#[command]
pub async fn print_pages(desk: State<'_, Desk>, request: Request<'_>) -> Result<()> {
    let bytes = body_of(&request)?;
    let copies =
        request.headers().get("copies").and_then(|v| v.to_str().ok()?.parse().ok()).unwrap_or(1);
    print::print_pdf(desk.settings.get().devices.page_printer, bytes, copies).await
}

fn body_of(request: &Request<'_>) -> Result<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err(Error::Printer("the document must be sent as bytes".into())),
    }
}
