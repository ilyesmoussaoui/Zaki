use crate::{
    error::{Error, Result},
    settings::Server,
};
use reqwest::{Certificate, Client, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{sync::Once, time::Duration};

const CONNECT: Duration = Duration::from_secs(4);
/// Long enough for a year-end export on a slow server.
const ANSWER: Duration = Duration::from_secs(120);

/// What the first page shows, so that a person can recognise their server.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub address: String,
    /// The name of the company. Absent on the vendor's cloud and before activation.
    pub company: Option<String>,
    /// For a server with its own certificate: to compare with what the server itself shows.
    pub fingerprint: Option<String>,
    #[serde(skip)]
    pub server: Server,
}

#[derive(Deserialize)]
struct Installation {
    role: String,
    company: Option<Company>,
}
#[derive(Deserialize)]
struct Company {
    name: String,
}

/// Accepts what people type: `192.168.1.10`, `zaki.local/`, `https://erp.example.dz/login`.
pub fn address_of(typed: &str) -> Result<String> {
    let typed = typed.trim();
    let rest = typed.split_once("://").map_or(typed, |(_, rest)| rest);
    let url = Url::parse(&format!("https://{rest}")).map_err(|_| Error::AddressInvalid)?;
    if url.host_str().is_none_or(str::is_empty) || !url.username().is_empty() {
        return Err(Error::AddressInvalid);
    }
    Ok(url.origin().ascii_serialization())
}

/// Reads aloud well over the phone, and 80 bits cannot be imitated.
pub fn fingerprint(der: &[u8]) -> String {
    let hash = Sha256::digest(der);
    let groups: Vec<String> =
        hash[..10].chunks(2).map(|pair| format!("{:02X}{:02X}", pair[0], pair[1])).collect();
    groups.join(" ")
}

/// With a certificate of its own, the server is trusted by that one alone. Otherwise by the
/// authorities this computer knows.
// `ring` needs no C toolchain to build on Windows, which the default provider does.
#[expect(deprecated)]
pub fn client(certificate: Option<&str>) -> Result<Client> {
    static PROVIDER: Once = Once::new();
    PROVIDER.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    let builder = Client::builder()
        .connect_timeout(CONNECT)
        .timeout(ANSWER)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("ZakiDesktop/", env!("CARGO_PKG_VERSION")))
        .https_only(true);
    let builder = match certificate {
        Some(pem) => {
            let own = Certificate::from_pem(pem.as_bytes()).map_err(Error::other)?;
            builder.tls_certs_only([own])
        }
        None => builder,
    };
    builder.build().map_err(Error::other)
}

async fn installation(client: &Client, address: &str) -> reqwest::Result<Option<Installation>> {
    let answer = client.get(format!("{address}/api/v1/installation")).send().await?;
    Ok(serde_json::from_slice(&answer.bytes().await?).ok())
}

fn found(
    address: String,
    about: Option<Installation>,
    own: Option<(String, String)>,
) -> Result<Found> {
    let about = about.filter(|a| a.role == "cloud" || a.role == "local").ok_or(Error::NotZaki)?;
    let (certificate, fingerprint) = own.unzip();
    Ok(Found {
        company: about.company.map(|company| company.name),
        fingerprint,
        server: Server { address: address.clone(), certificate },
        address,
    })
}

/// Looks for Zaki at an address. A customer's own server signs its certificate itself, so its
/// authority is fetched first, and a person compares the fingerprint before it is trusted.
pub async fn find(typed: &str) -> Result<Found> {
    let address = address_of(typed)?;
    let refused = match installation(&client(None)?, &address).await {
        Ok(about) => return found(address, about, None),
        Err(error) => error,
    };
    // Nothing but this public file is read without knowing who answers.
    let anyone = Client::builder()
        .connect_timeout(CONNECT)
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .tls_danger_accept_invalid_certs(true)
        .build()
        .map_err(Error::other)?;
    let answer = anyone
        .get(format!("{address}/zaki-certificate.crt"))
        .send()
        .await
        .map_err(|_| Error::Unreachable(refused.into()))?;
    let pem = answer.text().await.map_err(Error::other)?;
    let der = der_of(&pem).ok_or(Error::CertificateUnknown)?;
    let about = installation(&client(Some(&pem))?, &address)
        .await
        .map_err(|_| Error::CertificateUnknown)?;
    found(address, about, Some((pem, fingerprint(&der))))
}

fn der_of(pem: &str) -> Option<Vec<u8>> {
    use base64::{Engine, prelude::BASE64_STANDARD};
    let body = pem.split_once("-----BEGIN CERTIFICATE-----")?.1.split_once("-----END")?.0;
    BASE64_STANDARD.decode(body.split_whitespace().collect::<String>()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_what_people_type() {
        for (typed, address) in [
            (" 192.168.1.10 ", "https://192.168.1.10"),
            ("zaki.local/", "https://zaki.local"),
            ("http://erp.example.dz/login?x=1", "https://erp.example.dz"),
            ("server:8443", "https://server:8443"),
        ] {
            assert_eq!(address_of(typed).unwrap(), address);
        }
        for typed in ["", "   ", "a b", "https://me:secret@server"] {
            assert!(address_of(typed).is_err(), "{typed}");
        }
    }

    #[test]
    fn shortens_a_fingerprint_for_people() {
        assert_eq!(fingerprint(b"abc"), "BA78 16BF 8F01 CFEA 4141");
    }
}
