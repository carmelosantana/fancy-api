//! The port Fancy answers on. It stays the same between starts, because agents are set up with it.

use std::{fs, io, path::Path};

/// F-A-N-C-Y on a phone's keys. Below the ports that systems hand out by themselves.
pub const FIRST_PORT: u16 = 32629;

/// The port chosen earlier, or `None` before the first start.
pub fn load(file: &Path) -> Option<u16> {
    let settings: serde_json::Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    u16::try_from(settings.get("port")?.as_u64()?).ok().filter(|port| *port >= 1024)
}

pub fn save(file: &Path, port: u16) -> io::Result<()> {
    let new = file.with_extension("new");
    fs::write(&new, format!("{}\n", serde_json::json!({ "port": port })))?;
    fs::rename(new, file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempDir;

    #[test]
    fn remembers_the_port() {
        let dir = TempDir::new();
        let file = dir.path().join("settings.json");
        assert_eq!(load(&file), None);
        save(&file, 32630).unwrap();
        assert_eq!(load(&file), Some(32630));
    }

    #[test]
    fn ignores_a_damaged_or_unusable_value() {
        let dir = TempDir::new();
        let file = dir.path().join("settings.json");
        for text in ["", "{", "[]", r#"{"port":"32629"}"#, r#"{"port":80}"#, r#"{"port":99999}"#] {
            fs::write(&file, text).unwrap();
            assert_eq!(load(&file), None, "{text}");
        }
    }
}
