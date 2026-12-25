use crate::error::Result;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};

/// Choices of this computer, not of a person. Nothing here is secret.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub server: Option<Server>,
    pub devices: Devices,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    /// Origin only: `https://192.168.1.10`.
    pub address: String,
    /// The server's own authority, when no public one signed its certificate.
    pub certificate: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Devices {
    pub ticket_printer: Option<TicketPrinter>,
    /// The system's name of the A4 printer. Without one, its default printer is used.
    pub page_printer: Option<String>,
    pub scanner: Scanner,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketPrinter {
    #[serde(flatten)]
    pub target: Target,
    pub paper: Paper,
    /// A drawer is plugged into the printer.
    #[serde(default)]
    pub drawer: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    /// Installed on this computer, by USB or shared.
    System { name: String },
    /// On the network by itself. Nearly all listen on port 9100.
    Network { host: String, port: u16 },
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub enum Paper {
    #[serde(rename = "THERMAL_80")]
    Wide,
    #[serde(rename = "THERMAL_58")]
    Narrow,
}

/// A scanner that types like a keyboard needs nothing. The page recognises it by its speed.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Scanner {
    /// USB scanners in "HID POS" mode are found by themselves.
    #[default]
    Automatic,
    /// USB or Bluetooth scanners that appear as a serial port.
    Serial { port: String, baud: u32 },
}

pub struct SettingsFile {
    path: PathBuf,
    current: Mutex<Settings>,
}

impl SettingsFile {
    pub fn open(path: PathBuf) -> Self {
        let current = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self { path, current: Mutex::new(current) }
    }

    pub fn get(&self) -> Settings {
        self.current.lock().expect("settings").clone()
    }

    pub fn change(&self, edit: impl FnOnce(&mut Settings)) -> Result<Settings> {
        let mut current = self.current.lock().expect("settings");
        let mut next = current.clone();
        edit(&mut next);
        // Beside it first: a power cut must not leave half a file.
        let part = self.path.with_extension("part");
        fs::write(&part, serde_json::to_vec_pretty(&next)?)?;
        fs::rename(&part, &self.path)?;
        *current = next.clone();
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_choices_and_survives_a_damaged_file() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("settings.json");
        let file = SettingsFile::open(path.clone());
        file.change(|s| {
            s.devices.ticket_printer = Some(TicketPrinter {
                target: Target::Network { host: "192.168.1.50".into(), port: 9100 },
                paper: Paper::Wide,
                drawer: false,
            });
        })
        .unwrap();
        let read = serde_json::to_value(SettingsFile::open(path.clone()).get()).unwrap();
        assert_eq!(read["devices"]["ticketPrinter"]["kind"], "network");
        assert_eq!(read["devices"]["ticketPrinter"]["paper"], "THERMAL_80");
        assert_eq!(read["devices"]["scanner"]["kind"], "automatic");

        fs::write(&path, b"{ half").unwrap();
        assert!(SettingsFile::open(path).get().server.is_none());
    }
}
