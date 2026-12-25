use serde::{Serialize, Serializer};

/// What the screens receive: a code to translate, never a sentence.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("desktop.address_invalid")]
    AddressInvalid,
    #[error("desktop.server_unreachable")]
    Unreachable(#[source] Box<dyn std::error::Error + Send + Sync>),
    #[error("desktop.not_zaki")]
    NotZaki,
    #[error("desktop.certificate_unknown")]
    CertificateUnknown,
    #[error("desktop.printer_not_chosen")]
    PrinterNotChosen,
    #[error("desktop.printer_failed")]
    Printer(String),
    #[error("desktop.failed")]
    Other(#[source] Box<dyn std::error::Error + Send + Sync>),
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn other(error: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> Self {
        Self::Other(error.into())
    }
}
impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Self {
        Self::other(error)
    }
}
impl From<serde_json::Error> for Error {
    fn from(error: serde_json::Error) -> Self {
        Self::other(error)
    }
}
impl From<tauri::Error> for Error {
    fn from(error: tauri::Error) -> Self {
        Self::other(error)
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        use std::error::Error as _;
        #[derive(Serialize)]
        struct Shape {
            code: String,
            detail: Option<String>,
        }
        let detail = match self {
            Self::Printer(detail) => Some(detail.clone()),
            other => other.source().map(ToString::to_string),
        };
        Shape { code: self.to_string(), detail }.serialize(serializer)
    }
}
