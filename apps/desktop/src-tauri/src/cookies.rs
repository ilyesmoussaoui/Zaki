use std::collections::BTreeMap;

/// The session of the person, kept outside the page: no script can ever read it. The server
/// decides when it ends; there is one server, so there are no domains and no paths.
#[derive(Default)]
pub struct Cookies(BTreeMap<String, String>);

impl Cookies {
    pub fn parse(text: &str) -> Self {
        Self(
            text.split("; ")
                .filter_map(|pair| pair.split_once('='))
                .map(|(name, value)| (name.into(), value.into()))
                .collect(),
        )
    }

    pub fn header(&self) -> String {
        let pairs: Vec<String> =
            self.0.iter().map(|(name, value)| format!("{name}={value}")).collect();
        pairs.join("; ")
    }

    /// Takes one `Set-Cookie`. Returns whether anything changed.
    pub fn take(&mut self, line: &str) -> bool {
        let mut parts = line.split(';').map(str::trim);
        let Some((name, value)) = parts.next().and_then(|pair| pair.split_once('=')) else {
            return false;
        };
        let ended = value.is_empty()
            || parts.any(|part| part.to_ascii_lowercase().replace(' ', "") == "max-age=0");
        if ended {
            self.0.remove(name).is_some()
        } else {
            self.0.insert(name.into(), value.into()).as_deref() != Some(value)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_the_server() {
        let mut cookies = Cookies::default();
        assert!(cookies.take("__Host-session=abc=; Path=/; Secure; HttpOnly"));
        assert!(!cookies.take("__Host-session=abc=; Path=/"));
        assert_eq!(cookies.header(), "__Host-session=abc=");
        assert_eq!(Cookies::parse(&cookies.header()).header(), cookies.header());
        assert!(cookies.take("__Host-session=; Max-Age=0; Path=/"));
        assert_eq!(cookies.header(), "");
    }
}
