//! Runs the web app in a process of its own, with the Node.js this app brings along.
//! `server/main.cjs` is the other end: see there for the messages.

use std::{
    fs::OpenOptions,
    io::{self, BufRead, BufReader},
    os::unix::fs::OpenOptionsExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use tauri::Url;

#[derive(Debug, PartialEq)]
pub enum Event {
    /// Fancy answers at `url`, and `cookie` is a signed-in session.
    Ready { url: Url, cookie: String },
    /// Another program has the port.
    Busy,
    /// The process is gone. Always the last event.
    Ended,
}

pub struct Program {
    pub node: PathBuf,
    pub entry: PathBuf,
    pub data: PathBuf,
}

/// The only settings the server takes over from outside. Others could change what
/// Node.js runs, or point Fancy at another database.
const KEPT: [&str; 4] = ["LANG", "LC_ALL", "TMPDIR", "TZ"];

pub struct Server(Child);

impl Server {
    /// `on` is called from another thread.
    pub fn start(program: &Program, port: u16, on: impl Fn(Event) + Send + 'static) -> io::Result<Self> {
        let log = OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(program.data.join("fancy.log"))?;
        let mut child = Command::new(&program.node)
            .arg(&program.entry)
            .env_clear()
            .envs(KEPT.iter().filter_map(|name| Some((name, std::env::var_os(name)?))))
            .env("PORT", port.to_string())
            .env("FANCY_DATA_DIR", &program.data)
            .current_dir(&program.data)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log)
            .spawn()?;
        let messages = BufReader::new(child.stdout.take().expect("it is piped"));
        thread::spawn(move || {
            messages.lines().map_while(Result::ok).filter_map(|line| parse(&line)).for_each(&on);
            on(Event::Ended);
        });
        Ok(Self(child))
    }
}

impl Drop for Server {
    /// Closing its input asks it to end.
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let patience = Instant::now() + Duration::from_secs(3);
        while matches!(self.0.try_wait(), Ok(None)) {
            if Instant::now() > patience {
                let _ = self.0.kill();
                let _ = self.0.wait();
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

fn parse(line: &str) -> Option<Event> {
    let message: serde_json::Value = serde_json::from_str(line).ok()?;
    if message.get("busy").is_some() {
        return Some(Event::Busy);
    }
    let ready = message.get("ready")?;
    Some(Event::Ready { url: ready.get("url")?.as_str()?.parse().ok()?, cookie: ready.get("cookie")?.as_str()?.to_owned() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempDir;
    use std::{fs, sync::mpsc::channel};

    /// Runs a shell script in the place of Node.js.
    fn run(dir: &TempDir, script: &str) -> (Server, std::sync::mpsc::Receiver<Event>) {
        let program = Program { node: "/bin/sh".into(), entry: dir.path().join("script"), data: dir.path().to_owned() };
        fs::write(&program.entry, script).unwrap();
        let (tell, told) = channel();
        (Server::start(&program, 4000, move |event| drop(tell.send(event))).unwrap(), told)
    }

    const SOON: Duration = Duration::from_secs(5);

    #[test]
    fn passes_on_what_the_server_says() {
        let dir = TempDir::new();
        let (_server, told) = run(
            &dir,
            r#"echo noise; echo '{"ready":{"url":"http://127.0.0.1:'$PORT'","cookie":"abc"}}'; echo '{"busy":true}'; echo trouble >&2"#,
        );
        let url = "http://127.0.0.1:4000".parse().unwrap();
        assert_eq!(told.recv_timeout(SOON).unwrap(), Event::Ready { url, cookie: "abc".into() });
        assert_eq!(told.recv_timeout(SOON).unwrap(), Event::Busy);
        assert_eq!(told.recv_timeout(SOON).unwrap(), Event::Ended);
        assert_eq!(fs::read_to_string(dir.path().join("fancy.log")).unwrap(), "trouble\n");
    }

    #[test]
    fn hands_over_no_settings_from_outside() {
        let dir = TempDir::new();
        std::env::set_var("DATABASE_URL", "libsql://elsewhere.example");
        std::env::set_var("NODE_OPTIONS", "--inspect");
        let (_server, told) = run(&dir, "/usr/bin/env > env");
        assert_eq!(told.recv_timeout(SOON).unwrap(), Event::Ended);
        let env = fs::read_to_string(dir.path().join("env")).unwrap();
        assert!(env.contains("PORT=4000"), "{env}");
        assert!(!env.contains("DATABASE_URL") && !env.contains("NODE_OPTIONS") && !env.contains("HOME="), "{env}");
    }

    #[test]
    fn ends_with_the_app() {
        let dir = TempDir::new();
        let (server, told) = run(&dir, "read line; echo gone > ended");
        drop(server);
        assert_eq!(told.recv_timeout(SOON).unwrap(), Event::Ended);
        assert!(dir.path().join("ended").exists());
    }
}
