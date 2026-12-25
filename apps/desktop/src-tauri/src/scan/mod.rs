//! Barcode scanners that do not type. A code goes to the window as one `scan` event, whatever
//! keyboard language is active and whichever field has the focus.

mod descriptor;
mod hid;
mod serial;

use crate::settings::Scanner;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

pub use serial::{Port, ports};

pub type OnScan = Arc<dyn Fn(String) + Send + Sync>;

/// Listens until it is dropped.
pub struct Listener {
    stopped: Arc<AtomicBool>,
}

impl Listener {
    pub fn start(scanner: Scanner, on_scan: OnScan) -> Self {
        let stopped = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stopped);
        std::thread::spawn(move || match scanner {
            Scanner::Automatic => hid::listen(&flag, &on_scan),
            Scanner::Serial { port, baud } => serial::listen(&port, baud, &flag, &on_scan),
        });
        Self { stopped }
    }
}
impl Drop for Listener {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Relaxed);
    }
}

/// What a scanner sent, without its end marks. Separators inside a GS1 code are kept.
fn clean(bytes: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(bytes);
    let code = text.trim_matches(|c: char| c.is_control() || c == ' ');
    (!code.is_empty()).then(|| code.to_owned())
}

#[cfg(test)]
mod tests {
    use super::clean;

    #[test]
    fn removes_what_the_scanner_adds() {
        assert_eq!(clean(b"\x026130234001234\r\n").unwrap(), "6130234001234");
        assert_eq!(clean(b"0106130234\x1d10LOT").unwrap(), "0106130234\u{1d}10LOT");
        assert!(clean(b"\r\n").is_none());
    }
}
