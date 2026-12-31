//! Decides where the window may go. It shows Fancy and the app's own page, nothing else.

use tauri::Url;

#[derive(Debug, PartialEq)]
pub enum Go {
    /// Fancy, or the app's own page.
    Here,
    /// The buttons on the app's own page are links, so the page needs no access to the app.
    Retry,
    NewAddress,
    DataFolder,
    /// A website, for the browser.
    Browser,
    Nowhere,
}

/// `fancy` is where the server answers, while it does. The buttons count only when it does
/// not, because that is when the app's own page shows.
pub fn decide(to: &Url, fancy: Option<&Url>) -> Go {
    match (to.scheme(), to.host_str(), to.path()) {
        _ if fancy.is_some_and(|fancy| fancy.origin() == to.origin()) => Go::Here,
        ("tauri", Some("localhost"), "" | "/" | "/index.html") => Go::Here,
        ("tauri", Some("localhost"), "/retry") if fancy.is_none() => Go::Retry,
        ("tauri", Some("localhost"), "/new-address") if fancy.is_none() => Go::NewAddress,
        ("tauri", Some("localhost"), "/data-folder") if fancy.is_none() => Go::DataFolder,
        ("https", Some(_), _) => Go::Browser,
        _ => Go::Nowhere,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn go(to: &str) -> Go {
        decide(&to.parse().unwrap(), Some(&"http://127.0.0.1:32629".parse().unwrap()))
    }

    #[test]
    fn stays_with_fancy_and_its_own_page() {
        assert_eq!(go("http://127.0.0.1:32629/admin?a=b"), Go::Here);
        assert_eq!(go("tauri://localhost/index.html#busy"), Go::Here);
        assert_eq!(go("tauri://localhost"), Go::Here);
    }

    #[test]
    fn buttons_are_links_while_the_apps_own_page_shows() {
        let press = |to: &str| decide(&to.parse().unwrap(), None);
        assert_eq!(press("tauri://localhost/retry"), Go::Retry);
        assert_eq!(press("tauri://localhost/new-address"), Go::NewAddress);
        assert_eq!(press("tauri://localhost/data-folder"), Go::DataFolder);
    }

    #[test]
    fn fancys_pages_cannot_press_those_buttons() {
        for to in ["tauri://localhost/retry", "tauri://localhost/new-address", "tauri://localhost/data-folder"] {
            assert_eq!(go(to), Go::Nowhere, "{to}");
        }
    }

    #[test]
    fn websites_open_in_the_browser() {
        assert_eq!(go("https://example.com/"), Go::Browser);
    }

    #[test]
    fn everything_else_is_refused() {
        for to in [
            "http://127.0.0.1:32630/",
            "http://127.0.0.1.example.com:32629/",
            "http://localhost:32629/",
            "http://example.com/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "about:blank",
            "tauri://localhost/other",
        ] {
            assert_eq!(go(to), Go::Nowhere, "{to}");
        }
        assert_eq!(decide(&"http://127.0.0.1:32629/".parse().unwrap(), None), Go::Nowhere);
    }
}
