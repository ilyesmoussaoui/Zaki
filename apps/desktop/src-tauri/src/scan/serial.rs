use super::{OnScan, clean};
use serialport::SerialPortType;
use std::{
    io::{ErrorKind, Read},
    sync::atomic::{AtomicBool, Ordering},
    thread::sleep,
    time::{Duration, Instant},
};

/// Longer than the pause between two bytes, shorter than between two scans.
const END_OF_CODE: Duration = Duration::from_millis(80);
const AGAIN: Duration = Duration::from_secs(3);
const LONGEST: usize = 4096;

#[derive(serde::Serialize)]
pub struct Port {
    name: String,
    /// What the device calls itself, to find it in the list.
    device: Option<String>,
}

pub fn ports() -> Vec<Port> {
    serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|port| Port {
            device: match port.port_type {
                SerialPortType::UsbPort(usb) => usb.product.or(usb.manufacturer),
                _ => None,
            },
            name: port.port_name,
        })
        .collect()
}

pub fn listen(name: &str, baud: u32, stopped: &AtomicBool, on_scan: &OnScan) {
    while !stopped.load(Ordering::Relaxed) {
        // Unplugged, or not plugged in yet: it comes back by itself.
        if let Ok(mut port) = serialport::new(name, baud).timeout(END_OF_CODE).open() {
            read(&mut port, stopped, on_scan);
        }
        sleep(AGAIN);
    }
}

fn read(port: &mut impl Read, stopped: &AtomicBool, on_scan: &OnScan) {
    let mut code = Vec::new();
    let mut last = Instant::now();
    let mut buffer = [0; 256];
    let finish = |code: &mut Vec<u8>| {
        if let Some(text) = clean(&std::mem::take(code)) {
            on_scan(text);
        }
    };
    while !stopped.load(Ordering::Relaxed) {
        match port.read(&mut buffer) {
            Ok(0) => return,
            Ok(count) => {
                last = Instant::now();
                for byte in &buffer[..count] {
                    if matches!(byte, b'\r' | b'\n') || code.len() >= LONGEST {
                        finish(&mut code);
                    } else {
                        code.push(*byte);
                    }
                }
            }
            // Some scanners send no end mark at all.
            Err(error) if error.kind() == ErrorKind::TimedOut => {
                if last.elapsed() >= END_OF_CODE {
                    finish(&mut code);
                }
            }
            Err(_) => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    struct Line(Vec<Result<&'static [u8], ErrorKind>>);
    impl Read for Line {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            if self.0.is_empty() {
                return Ok(0);
            }
            match self.0.remove(0) {
                Ok(bytes) => {
                    buffer[..bytes.len()].copy_from_slice(bytes);
                    Ok(bytes.len())
                }
                Err(kind) => {
                    sleep(END_OF_CODE);
                    Err(kind.into())
                }
            }
        }
    }

    #[test]
    fn puts_codes_together_however_they_arrive() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let store = Arc::clone(&seen);
        let on_scan: OnScan = Arc::new(move |code| store.lock().unwrap().push(code));
        let mut line = Line(vec![
            Ok(b"61302"),
            Ok(b"34001234\r"),
            Ok(b"\nAAA\rBBB\r"),
            Ok(b"NO-END"),
            Err(ErrorKind::TimedOut),
        ]);
        read(&mut line, &AtomicBool::new(false), &on_scan);
        assert_eq!(*seen.lock().unwrap(), ["6130234001234", "AAA", "BBB", "NO-END"]);
    }
}
