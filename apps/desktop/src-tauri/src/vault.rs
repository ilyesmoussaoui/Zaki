use aes_gcm::{
    Aes256Gcm, Key, Nonce,
    aead::{Aead, AeadCore, KeyInit, OsRng, Payload},
};
use base64::{Engine, prelude::BASE64_STANDARD};

const SERVICE: &str = "dz.zaki.desktop";
const NONCE: usize = 12;

/// Encrypts everything this application writes about the company. The key stays in the
/// keychain of the Windows or Mac user, so a stolen disk or another user reads nothing.
pub struct Vault {
    cipher: Aes256Gcm,
    /// Without a keychain the key lasts as long as the window, and so does the copy.
    pub lasts: bool,
}

impl Vault {
    pub fn open() -> Self {
        match stored_key() {
            Ok(key) => Self::new(&key, true),
            Err(error) => {
                eprintln!("No keychain, so nothing is kept after closing: {error}");
                Self::new(&Aes256Gcm::generate_key(OsRng), false)
            }
        }
    }

    fn new(key: &Key<Aes256Gcm>, lasts: bool) -> Self {
        Self { cipher: Aes256Gcm::new(key), lasts }
    }

    /// `name` is bound to the content: a file put in the place of another does not open.
    pub fn seal(&self, name: &str, content: &[u8]) -> Vec<u8> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let mut sealed = nonce.to_vec();
        let payload = Payload { msg: content, aad: name.as_bytes() };
        sealed.extend(self.cipher.encrypt(&nonce, payload).expect("in-memory encryption"));
        sealed
    }

    pub fn open_sealed(&self, name: &str, sealed: &[u8]) -> Option<Vec<u8>> {
        let (nonce, msg) = sealed.split_at_checked(NONCE)?;
        self.cipher.decrypt(Nonce::from_slice(nonce), Payload { msg, aad: name.as_bytes() }).ok()
    }

    #[cfg(test)]
    pub fn for_tests(byte: u8) -> Self {
        Self::new(Key::<Aes256Gcm>::from_slice(&[byte; 32]), true)
    }
}

fn stored_key() -> Result<Key<Aes256Gcm>, keyring::Error> {
    let entry = keyring::Entry::new(SERVICE, "cache-key")?;
    let known = match entry.get_password() {
        Ok(text) => BASE64_STANDARD.decode(text).ok().filter(|bytes| bytes.len() == 32),
        Err(keyring::Error::NoEntry) => None,
        Err(error) => return Err(error),
    };
    if let Some(bytes) = known {
        return Ok(*Key::<Aes256Gcm>::from_slice(&bytes));
    }
    let key = Aes256Gcm::generate_key(OsRng);
    entry.set_password(&BASE64_STANDARD.encode(key))?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_with_its_key_and_under_its_name() {
        let vault = Vault::for_tests(1);
        let sealed = vault.seal("a", b"SARL El Bahdja");
        assert_eq!(vault.open_sealed("a", &sealed).unwrap(), b"SARL El Bahdja");
        assert!(vault.open_sealed("b", &sealed).is_none());
        assert!(Vault::for_tests(2).open_sealed("a", &sealed).is_none());
        assert!(!sealed.windows(4).any(|w| w == b"SARL"));
        assert!(vault.open_sealed("a", b"short").is_none());
    }
}
