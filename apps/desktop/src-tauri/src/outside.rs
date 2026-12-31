//! Opens things in other programs: websites, and folders in the file manager.

use std::{
    ffi::{OsStr, OsString},
    process::{Command, Stdio},
    thread,
};

/// An AppImage points its own process at the libraries it brings. Other programs must not see that.
/// Drops every part of a variable that lies in `image`, and the variable with it if nothing is left.
fn without_image(vars: impl Iterator<Item = (OsString, OsString)>, image: &str) -> Vec<(OsString, OsString)> {
    vars.filter_map(|(name, value)| {
        let Some(text) = value.to_str().filter(|text| text.contains(image)) else { return Some((name, value)) };
        let rest: Vec<_> = text.split(':').filter(|part| !part.is_empty() && !part.starts_with(image)).collect();
        (!rest.is_empty()).then(|| (name, rest.join(":").into()))
    })
    .collect()
}

pub fn open(target: impl AsRef<OsStr>) {
    if cfg!(feature = "e2e") {
        return eprintln!("[open] {}", target.as_ref().display());
    }
    let mut command = Command::new(if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" });
    if let Some(image) = std::env::var("APPDIR").ok().filter(|image| image.starts_with('/')) {
        command.env_clear().envs(without_image(std::env::vars_os(), &image));
    }
    command.arg(target).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    match command.spawn() {
        Ok(mut child) => drop(thread::spawn(move || child.wait())),
        Err(error) => eprintln!("[fancy] could not open it: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_outside_do_not_get_the_images_libraries() {
        let vars = [
            ("LD_LIBRARY_PATH", "/tmp/.mount_x/usr/lib:/tmp/.mount_x/lib"),
            ("PATH", "/tmp/.mount_x/usr/bin:/usr/bin:/bin"),
            ("XDG_DATA_DIRS", "/tmp/.mount_x/usr/share::/usr/share:/var/lib/snapd/desktop"),
            ("HOME", "/home/me"),
            ("LS_COLORS", "a::b"),
        ];
        let kept = without_image(vars.iter().map(|(name, value)| (name.into(), value.into())), "/tmp/.mount_x");
        let expected = [
            ("PATH", "/usr/bin:/bin"),
            ("XDG_DATA_DIRS", "/usr/share:/var/lib/snapd/desktop"),
            ("HOME", "/home/me"),
            ("LS_COLORS", "a::b"),
        ];
        assert_eq!(kept, expected.map(|(name, value)| (name.into(), value.into())));
    }
}
