//! Where an exported API is saved.

use std::path::{Path, PathBuf};

/// For desktops that name no folder for downloads, as some on Linux do.
pub fn folder(home: &Path) -> PathBuf {
    let usual = home.join("Downloads");
    if usual.is_dir() { usual } else { home.to_owned() }
}

/// A name in `dir` that is not taken: "books.yaml", then "books (2).yaml".
/// Only the last part of the suggestion counts, so a file cannot end up elsewhere.
pub fn free_path(dir: &Path, suggested: &Path) -> PathBuf {
    let name = suggested.file_name().and_then(|name| name.to_str()).filter(|name| !name.starts_with('.')).unwrap_or("export");
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) => (stem, format!(".{extension}")),
        None => (name, String::new()),
    };
    (1..)
        .map(|count| dir.join(if count == 1 { name.to_owned() } else { format!("{stem} ({count}){extension}") }))
        .find(|path| path.symlink_metadata().is_err())
        .expect("some number is free")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempDir;
    use std::fs;

    #[test]
    fn finds_a_folder_on_a_bare_desktop() {
        let home = TempDir::new();
        assert_eq!(folder(home.path()), home.path());
        fs::create_dir(home.path().join("Downloads")).unwrap();
        assert_eq!(folder(home.path()), home.path().join("Downloads"));
    }

    #[test]
    fn never_replaces_a_file() {
        let dir = TempDir::new();
        let next = || free_path(dir.path(), Path::new("/anywhere/books.yaml"));
        assert_eq!(next(), dir.path().join("books.yaml"));
        fs::write(next(), "").unwrap();
        assert_eq!(next(), dir.path().join("books (2).yaml"));
        std::os::unix::fs::symlink("/nowhere", next()).unwrap();
        assert_eq!(next(), dir.path().join("books (3).yaml"));
    }

    #[test]
    fn stays_in_the_folder() {
        let dir = TempDir::new();
        for suggested in ["", "/", "..", "../..", ".bashrc"] {
            assert_eq!(free_path(dir.path(), Path::new(suggested)), dir.path().join("export"), "{suggested}");
        }
        assert_eq!(free_path(dir.path(), Path::new("../../x.json")), dir.path().join("x.json"));
    }
}
