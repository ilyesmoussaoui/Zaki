//! Printing without a dialog, on the printer chosen for this computer.

use crate::{
    error::{Error, Result},
    settings::Target,
};
use serde::Serialize;
use std::time::Duration;
use tokio::{io::AsyncWriteExt, net::TcpStream, time::timeout};

#[cfg(windows)]
#[path = "windows.rs"]
mod system;
#[cfg(not(windows))]
#[path = "cups.rs"]
mod system;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Printer {
    pub name: String,
    pub is_default: bool,
}

/// Bytes the printer understands by itself (ESC/POS): the system must not touch them.
pub async fn send_raw(target: Target, bytes: Vec<u8>) -> Result<()> {
    match target {
        Target::Network { host, port } => send_to_network(&host, port, &bytes).await,
        Target::System { name } => blocking(move || system::send_raw(&name, &bytes)).await,
    }
}

/// A PDF on A4, on the chosen printer or the system's default one.
pub async fn print_pdf(printer: Option<String>, pdf: Vec<u8>, copies: u16) -> Result<()> {
    if !pdf.starts_with(b"%PDF-") {
        return Err(Error::Printer("not a PDF".into()));
    }
    blocking(move || system::print_pdf(printer.as_deref(), &pdf, copies.clamp(1, 20))).await
}

pub async fn printers() -> Result<Vec<Printer>> {
    blocking(system::printers).await
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(Error::other)?
}

async fn send_to_network(host: &str, port: u16, bytes: &[u8]) -> Result<()> {
    let failed = |error: std::io::Error| Error::Printer(error.to_string());
    let sending = async {
        let mut printer = TcpStream::connect((host, port)).await?;
        printer.write_all(bytes).await?;
        // Cheap printers forget the end of a ticket when the line drops at once.
        printer.shutdown().await
    };
    timeout(Duration::from_secs(10), sending)
        .await
        .map_err(|_| Error::Printer("no answer after 10 s".into()))?
        .map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{io::AsyncReadExt, net::TcpListener};

    #[tokio::test]
    async fn sends_a_ticket_untouched_to_a_network_printer() {
        let printer = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = printer.local_addr().unwrap().port();
        let paper = tokio::spawn(async move {
            let mut received = Vec::new();
            printer.accept().await.unwrap().0.read_to_end(&mut received).await.unwrap();
            received
        });
        let ticket: Vec<u8> = (0..=255).cycle().take(100_000).collect();
        let target = Target::Network { host: "127.0.0.1".into(), port };
        send_raw(target, ticket.clone()).await.unwrap();
        assert_eq!(paper.await.unwrap(), ticket);
    }

    #[tokio::test]
    async fn says_when_the_printer_is_off() {
        let target = Target::Network { host: "127.0.0.1".into(), port: 1 };
        assert!(matches!(send_raw(target, vec![1]).await, Err(Error::Printer(_))));
        assert!(matches!(print_pdf(None, b"<html>".to_vec(), 1).await, Err(Error::Printer(_))));
    }
}
