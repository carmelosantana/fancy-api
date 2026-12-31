//! Lets e2e/run.mjs drive the real window: one "id command argument" a line on standard
//! input, one {"id", "answer"} a line on standard output. A page that is just being
//! replaced takes an `eval` with it, so that one can stay without an answer. Only in builds with the `e2e` feature.

use crate::{show, window, Fancy};
use std::io::{stdin, BufRead};
use tauri::{AppHandle, Manager};

/// scripts/bundle.mjs looks for this in a finished app.
const MARK: &str = "fancy-e2e-commands";

pub fn listen(app: AppHandle) {
    say("ready", MARK);
    std::thread::spawn(move || {
        for line in stdin().lock().lines().map_while(Result::ok) {
            let mut words = line.splitn(3, ' ');
            let id = words.next().unwrap_or_default().to_owned();
            let (command, rest) = (words.next().unwrap_or_default(), words.next().unwrap_or_default());
            let window = window(&app);
            match command {
                "eval" => {
                    // The callback gets JSON, or nothing for `undefined`.
                    let _ = window.eval_with_callback(rest, move |result| {
                        say(&id, serde_json::from_str::<serde_json::Value>(&result).unwrap_or_default())
                    });
                }
                "url" => say(&id, window.url().map(String::from).unwrap_or_default()),
                "visible" => say(&id, window.is_visible().unwrap_or_default()),
                "close" => say(&id, window.close().is_ok()),
                "show" => {
                    show(&app);
                    say(&id, true);
                }
                // Ends the server as if it had crashed.
                "crash" => {
                    let server = app.state::<Fancy>().state.lock().unwrap().server.take();
                    drop(server);
                    say(&id, true);
                }
                #[cfg(target_os = "macos")]
                "shot" => shot(&window, id, rest.to_owned()),
                "quit" => app.exit(0),
                _ => say(&id, "unknown command"),
            }
        }
    });
}

fn say(id: &str, answer: impl Into<serde_json::Value>) {
    println!("{}", serde_json::json!({ "id": id, "answer": answer.into() }));
}

/// A picture of the page. Recording the screen would need a permission that a test cannot give itself.
#[cfg(target_os = "macos")]
fn shot(window: &tauri::WebviewWindow, id: String, path: String) {
    use objc2::AnyThread;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError, NSString};
    let _ = window.with_webview(move |webview| unsafe {
        let webview = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
        let done = block2::RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            let saved = image
                .as_ref()
                .and_then(|image| NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &*image.TIFFRepresentation()?))
                .and_then(|bits| bits.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()))
                .is_some_and(|png| png.writeToFile_atomically(&NSString::from_str(&path), true));
            say(&id, saved);
        });
        webview.takeSnapshotWithConfiguration_completionHandler(None, &done);
    });
}
