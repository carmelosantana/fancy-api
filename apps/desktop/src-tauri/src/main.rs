//! Fancy for the desktop: a window on the same web app that runs on a server, which
//! this starts for one person on 127.0.0.1. It goes on in the tray when the window is
//! closed, so agents can still reach it.

#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!("The e2e feature lets anyone who starts the app drive it, so it cannot be in a release");

mod downloads;
#[cfg(feature = "e2e")]
mod e2e;
mod instance;
mod navigation;
mod outside;
mod server;
mod settings;
#[cfg(test)]
mod testing;

use instance::Instance;
use navigation::Go;
use server::{Event, Program, Server};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process,
    sync::Mutex,
    thread,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    webview::{cookie::SameSite, Cookie, DownloadEvent, NewWindowResponse},
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

const NEW_VERSIONS: &str = "https://github.com/carmelosantana/fancy-api/releases/latest";

struct Fancy {
    program: Program,
    settings: PathBuf,
    /// Never held while asking the window for something: the window may be asking for it.
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// Counts the starts, to tell the running server from an earlier one.
    run: u32,
    server: Option<Server>,
    url: Option<Url>,
}

/// The parts of ui/index.html.
#[derive(Clone, Copy)]
enum Page {
    Starting,
    Busy,
    Stopped,
}

fn main() {
    tauri::Builder::default()
        .setup(|app| Ok(set_up(app.handle())?))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("the app's own configuration is valid")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show(app),
            RunEvent::Exit => {
                let server = app.try_state::<Fancy>().and_then(|fancy| {
                    let mut state = fancy.state.lock().unwrap();
                    state.run += 1;
                    state.server.take()
                });
                drop(server);
            }
            _ => {}
        });
}

fn set_up(app: &AppHandle) -> tauri::Result<()> {
    let data = app.path().app_data_dir()?;
    fs::create_dir_all(&data)?;
    fs::set_permissions(&data, fs::Permissions::from_mode(0o700))?;
    // A socket's path has a length limit, which a long home folder could break. From here it is short.
    let before = std::env::current_dir();
    std::env::set_current_dir(&data)?;
    let instance = instance::claim(Path::new(""))?;
    // The AppImage finds WebKit's programs from the folder it started in.
    if let Ok(before) = before {
        std::env::set_current_dir(before)?;
    }
    match instance {
        Instance::Other => process::exit(0),
        Instance::Only(claim) => {
            let app = app.clone();
            claim.on_open(move || show(&app));
        }
    }
    let settings = data.join("settings.json");
    let port = settings::load(&settings);
    app.manage(Fancy { program: program(app, data)?, settings, state: Mutex::default() });
    open_window(app)?;
    add_tray(app)?;
    start(app, port.unwrap_or(settings::FIRST_PORT), if port.is_some() { 0 } else { 20 });
    #[cfg(feature = "e2e")]
    e2e::listen(app.clone());
    Ok(())
}

fn program(app: &AppHandle, data: PathBuf) -> tauri::Result<Program> {
    let resources = app.path().resource_dir()?;
    // Programs belong next to the app's own on a Mac, or its signature would not cover them properly.
    let node = if cfg!(target_os = "macos") { tauri::process::current_binary(&app.env())?.with_file_name("fancy-server") } else { resources.join("fancy-server") };
    Ok(Program { node, entry: resources.join("server/main.cjs"), data })
}

/// Starts the server, in place of one that runs. While `spare` lasts, the next port is
/// tried if this one is taken. Afterwards the user decides, because agents know the old one.
fn start(app: &AppHandle, port: u16, spare: u16) {
    let fancy = app.state::<Fancy>();
    let (run, old) = {
        let mut state = fancy.state.lock().unwrap();
        state.run += 1;
        state.url = None;
        (state.run, state.server.take())
    };
    drop(old);
    go(app, page(Page::Starting));
    let on = {
        let app = app.clone();
        move |event| on_server(&app, run, port, spare, event)
    };
    match Server::start(&fancy.program, port, on) {
        Ok(server) => {
            let mut state = fancy.state.lock().unwrap();
            if state.run == run {
                state.server = Some(server);
            }
        }
        Err(error) => {
            eprintln!("[fancy] the server did not start: {error}");
            go(app, page(Page::Stopped));
        }
    }
}

fn on_server(app: &AppHandle, run: u32, port: u16, spare: u16, event: Event) {
    let fancy = app.state::<Fancy>();
    {
        let mut state = fancy.state.lock().unwrap();
        if state.run != run {
            return;
        }
        match &event {
            Event::Ready { url, .. } => state.url = Some(url.clone()),
            // Nothing that this server says afterwards matters.
            Event::Busy | Event::Ended => {
                state.run += 1;
                state.url = None;
            }
        }
    }
    match event {
        Event::Ready { url, cookie } => {
            if let Err(error) = settings::save(&fancy.settings, port) {
                eprintln!("[fancy] could not remember the port: {error}");
            }
            sign_in(app, &url, cookie);
        }
        Event::Busy if spare > 0 => start(app, port + 1, spare - 1),
        Event::Busy => go(app, page(Page::Busy)),
        Event::Ended => go(app, page(Page::Stopped)),
    }
}

fn sign_in(app: &AppHandle, url: &Url, session: String) {
    let cookie = Cookie::build(("fancy_session", session))
        .domain(url.host_str().unwrap_or_default().to_owned())
        .path("/")
        .http_only(true)
        .same_site(SameSite::Lax)
        .build();
    if let Err(error) = window(app).set_cookie(cookie) {
        eprintln!("[fancy] could not sign in: {error}");
    }
    go(app, url.join("/admin").expect("it is a valid path"));
}

fn window(app: &AppHandle) -> WebviewWindow {
    app.get_webview_window("main").expect("closing only hides it")
}

fn page(page: Page) -> Url {
    let part = match page {
        Page::Starting => "starting",
        Page::Busy => "busy",
        Page::Stopped => "stopped",
    };
    format!("tauri://localhost/index.html#{part}").parse().expect("it is a valid address")
}

fn go(app: &AppHandle, to: Url) {
    if let Err(error) = window(app).navigate(to) {
        eprintln!("[fancy] could not change the page: {error}");
    }
}

fn show(app: &AppHandle) {
    let window = window(app);
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let (handle, new_window) = (app.clone(), app.clone());
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Fancy")
        .inner_size(1120.0, 780.0)
        .min_inner_size(380.0, 480.0)
        // Nothing of the session or the pages needs to be on disk.
        .incognito(true)
        .on_navigation(move |to| follow(&handle, to))
        .on_new_window(move |to, _| {
            if follow(&new_window, &to) {
                go(&new_window, to);
            }
            NewWindowResponse::Deny
        })
        .on_download(|webview, event| {
            let Ok(home) = webview.path().home_dir() else { return false };
            let folder = webview.path().download_dir().unwrap_or_else(|_| downloads::folder(&home));
            match event {
                DownloadEvent::Requested { destination, .. } => *destination = downloads::free_path(&folder, destination),
                DownloadEvent::Finished { success: true, .. } => outside::open(folder),
                _ => {}
            }
            true
        })
        .build()?;
    Ok(())
}

/// Whether the window itself goes there. Everything else that was asked for is done here.
fn follow(app: &AppHandle, to: &Url) -> bool {
    let fancy = app.state::<Fancy>();
    let decision = navigation::decide(to, fancy.state.lock().unwrap().url.as_ref());
    let port = settings::load(&fancy.settings).unwrap_or(settings::FIRST_PORT);
    // Stopping the old server can take a moment.
    let restart = |port, spare| {
        let app = app.clone();
        thread::spawn(move || start(&app, port, spare));
    };
    match decision {
        Go::Here => return true,
        Go::Retry => restart(port, 0),
        Go::NewAddress => restart(port + 1, 20),
        Go::DataFolder => outside::open(&fancy.program.data),
        Go::Browser => outside::open(to.as_str()),
        Go::Nowhere => {}
    }
    false
}

fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let version = MenuItem::new(app, format!("Fancy {}", app.package_info().version), false, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &item("open", "Open Fancy")?,
            &item("data", "Show data folder")?,
            &item("versions", "Look for a new version")?,
            &PredefinedMenuItem::separator(app)?,
            &version,
            &item("quit", "Quit Fancy")?,
        ],
    )?;
    let tray = TrayIconBuilder::with_id("fancy");
    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(tauri::include_image!("icons/tray-mac.png"));
    #[cfg(not(target_os = "macos"))]
    let tray = tray.icon(tauri::include_image!("icons/tray.png"));
    tray
        .tooltip("Fancy")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show(app),
            "data" => outside::open(&app.state::<Fancy>().program.data),
            "versions" => outside::open(NEW_VERSIONS),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}
