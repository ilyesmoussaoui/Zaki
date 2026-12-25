use crate::vault::Vault;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Past this, the least recently written answers go. An office PC often has a small disk.
const MAX_BYTES: u64 = 200 * 1024 * 1024;
/// A price list of last week does more harm than none.
const MAX_AGE: Duration = Duration::from_secs(3 * 24 * 3600);

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Stored {
    pub content_type: String,
    /// Seconds since 1970.
    pub at: u64,
    #[serde(skip)]
    pub body: Vec<u8>,
}

/// The application's own files, and the last answers of the server, both encrypted.
pub struct Cache {
    folder: PathBuf,
    vault: Vault,
}

/// Whose answers: they are kept apart, so nobody sees those of a colleague.
pub enum Shelf<'a> {
    Files,
    Answers { session: &'a str },
}

fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

impl Cache {
    pub fn open(folder: PathBuf, vault: Vault) -> std::io::Result<Self> {
        // Its key is gone, so nothing in there can be read any more.
        if !vault.lasts && folder.exists() {
            fs::remove_dir_all(&folder)?;
        }
        fs::create_dir_all(&folder)?;
        let cache = Self { folder, vault };
        cache.tidy();
        Ok(cache)
    }

    fn shelf(&self, shelf: &Shelf) -> PathBuf {
        match shelf {
            Shelf::Files => self.folder.join("files"),
            Shelf::Answers { session } => self.folder.join("answers").join(digest(session)),
        }
    }

    pub fn put(
        &self,
        shelf: &Shelf,
        key: &str,
        content_type: &str,
        body: &[u8],
    ) -> std::io::Result<()> {
        let at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
        let head = serde_json::to_vec(&Stored {
            content_type: content_type.into(),
            at,
            body: Vec::new(),
        })?;
        let mut content = u32::try_from(head.len()).unwrap_or(0).to_be_bytes().to_vec();
        content.extend(head);
        content.extend(body);
        self.write(&self.shelf(shelf).join(digest(key)), key, &content)
    }

    pub fn get(&self, shelf: &Shelf, key: &str) -> Option<Stored> {
        let content = self.read(&self.shelf(shelf).join(digest(key)), key)?;
        let (size, rest) = content.split_at_checked(4)?;
        let (head, body) =
            rest.split_at_checked(u32::from_be_bytes(size.try_into().ok()?) as usize)?;
        let stored: Stored = serde_json::from_slice(head).ok()?;
        let age = SystemTime::now().duration_since(UNIX_EPOCH + Duration::from_secs(stored.at));
        // The application itself does not go stale: it comes with the server.
        if matches!(shelf, Shelf::Answers { .. }) && age.is_ok_and(|age| age > MAX_AGE) {
            return None;
        }
        Some(Stored { body: body.to_vec(), ..stored })
    }

    /// The person signed out.
    pub fn forget(&self, session: &str) {
        let _ = fs::remove_dir_all(self.shelf(&Shelf::Answers { session }));
    }

    pub fn clear(&self) {
        for name in ["files", "answers", "session"] {
            let path = self.folder.join(name);
            let _ = if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
        }
    }

    pub fn save_session(&self, content: &[u8]) -> std::io::Result<()> {
        self.write(&self.folder.join("session"), "session", content)
    }
    pub fn session(&self) -> Option<Vec<u8>> {
        self.read(&self.folder.join("session"), "session")
    }

    fn write(&self, path: &Path, name: &str, content: &[u8]) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let part = path.with_extension("part");
        fs::write(&part, self.vault.seal(name, content))?;
        fs::rename(part, path)
    }
    fn read(&self, path: &Path, name: &str) -> Option<Vec<u8>> {
        self.vault.open_sealed(name, &fs::read(path).ok()?)
    }

    /// Once per start: drops what is too old, then what is too much.
    fn tidy(&self) {
        let mut found = Vec::new();
        collect(&self.folder, &mut found);
        let answers = self.folder.join("answers");
        found.retain(|(path, at, _)| {
            let old = path.starts_with(&answers) && at.elapsed().is_ok_and(|age| age > MAX_AGE);
            !(old && fs::remove_file(path).is_ok())
        });
        found.sort_by_key(|(_, at, _)| std::cmp::Reverse(*at));
        let mut total = 0;
        for (path, _, size) in found {
            total += size;
            if total > MAX_BYTES {
                let _ = fs::remove_file(path);
            }
        }
    }
}

fn collect(folder: &Path, found: &mut Vec<(PathBuf, SystemTime, u64)>) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let Ok(about) = entry.metadata() else { continue };
        if about.is_dir() {
            collect(&entry.path(), found);
        } else {
            found.push((entry.path(), about.modified().unwrap_or(UNIX_EPOCH), about.len()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AMINA: Shelf = Shelf::Answers { session: "amina" };

    #[test]
    fn keeps_each_session_apart() {
        let folder = tempfile::tempdir().unwrap();
        let cache = Cache::open(folder.path().into(), Vault::for_tests(1)).unwrap();
        cache.put(&AMINA, "/api/v1/products", "application/json", b"[1]").unwrap();
        assert_eq!(cache.get(&AMINA, "/api/v1/products").unwrap().body, b"[1]");
        assert!(cache.get(&Shelf::Answers { session: "karim" }, "/api/v1/products").is_none());
        assert!(cache.get(&Shelf::Files, "/api/v1/products").is_none());

        cache.forget("amina");
        assert!(cache.get(&AMINA, "/api/v1/products").is_none());
    }

    #[test]
    fn opens_again_after_a_restart_with_the_same_key_only() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("cache");
        let open = |byte| Cache::open(path.clone(), Vault::for_tests(byte)).unwrap();
        open(1).put(&Shelf::Files, "/", "text/html", b"<html>").unwrap();
        assert_eq!(open(1).get(&Shelf::Files, "/").unwrap().content_type, "text/html");
        assert!(open(2).get(&Shelf::Files, "/").is_none());
    }

    #[test]
    fn a_damaged_file_is_a_missing_one() {
        let folder = tempfile::tempdir().unwrap();
        let cache = Cache::open(folder.path().into(), Vault::for_tests(1)).unwrap();
        cache.put(&Shelf::Files, "/", "text/html", b"<html>").unwrap();
        fs::write(cache.shelf(&Shelf::Files).join(digest("/")), b"garbage").unwrap();
        assert!(cache.get(&Shelf::Files, "/").is_none());
    }
}
