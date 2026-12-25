use super::{
    OnScan, clean,
    descriptor::{Layout, is_scanner, layout},
};
use hidapi::{HidApi, HidDevice, MAX_REPORT_DESCRIPTOR_SIZE};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread::sleep,
    time::{Duration, Instant},
};

/// How long a scanner may stay unnoticed after it was plugged in.
const LOOK_AGAIN: Duration = Duration::from_secs(3);
/// Together with the number of scanners, the delay before a code appears.
const WAIT_MS: i32 = 20;
const LONGEST: usize = 4096;

struct Open {
    path: std::ffi::CString,
    device: HidDevice,
    layout: Layout,
    /// The beginning of a long code that arrives in several reports.
    part: Vec<u8>,
}

/// Every scanner in "HID POS" mode, plugged in now or later.
pub fn listen(stopped: &AtomicBool, on_scan: &OnScan) {
    let mut api = match HidApi::new() {
        Ok(api) => api,
        Err(error) => {
            eprintln!("USB scanners cannot be read: {error}");
            return;
        }
    };
    let mut open: Vec<Open> = Vec::new();
    let mut looked = None::<Instant>;
    while !stopped.load(Ordering::Relaxed) {
        if looked.is_none_or(|at| at.elapsed() > LOOK_AGAIN) {
            let _ = api.refresh_devices();
            open.extend(newcomers(&api, &open));
            looked = Some(Instant::now());
        }
        if open.is_empty() {
            sleep(Duration::from_millis(500));
            continue;
        }
        // One that no longer answers was unplugged.
        open.retain_mut(|scanner| scanner.read(on_scan).is_ok());
    }
}

fn newcomers(api: &HidApi, known: &[Open]) -> Vec<Open> {
    api.device_list()
        .filter(|about| is_scanner(about.usage_page()))
        .filter(|about| known.iter().all(|open| open.path.as_c_str() != about.path()))
        .filter_map(|about| {
            let device = about.open_device(api).ok()?;
            let mut descriptor = [0; MAX_REPORT_DESCRIPTOR_SIZE];
            let size = device.get_report_descriptor(&mut descriptor).ok()?;
            let layout = layout(&descriptor[..size])?;
            Some(Open { path: about.path().into(), device, layout, part: Vec::new() })
        })
        .collect()
}

impl Open {
    fn read(&mut self, on_scan: &OnScan) -> hidapi::HidResult<()> {
        let mut report = [0; 1024];
        let size = self.device.read_timeout(&mut report, WAIT_MS)?;
        let Some((data, more)) = self.layout.read(&report[..size]).filter(|_| size > 0) else {
            return Ok(());
        };
        self.part.extend(data);
        if more && self.part.len() < LONGEST {
            return Ok(());
        }
        if let Some(code) = clean(&std::mem::take(&mut self.part)) {
            on_scan(code);
        }
        Ok(())
    }
}
