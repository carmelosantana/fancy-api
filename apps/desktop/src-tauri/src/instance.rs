//! Keeps Fancy to one running copy per user, because the database has one owner.
//! Opening it a second time brings the first one's window to the front.

use std::{
    fs::{self, File, TryLockError},
    io,
    os::unix::net::{UnixListener, UnixStream},
    path::Path,
    thread,
    time::Duration,
};

pub enum Instance {
    /// This is the only copy, for as long as the value lives.
    Only(Claim),
    /// Another copy runs and was asked to show itself.
    Other,
}

pub struct Claim {
    _lock: File,
    listener: UnixListener,
}

pub fn claim(dir: &Path) -> io::Result<Instance> {
    let lock = File::create(dir.join("lock"))?;
    let socket = dir.join("open.sock");
    // The other copy may have started a moment ago and not listen yet, or be about to end.
    for _ in 0..60 {
        match lock.try_lock() {
            Ok(()) => {
                // Left behind by a copy that did not end properly.
                let _ = fs::remove_file(&socket);
                return Ok(Instance::Only(Claim { _lock: lock, listener: UnixListener::bind(socket)? }));
            }
            Err(TryLockError::WouldBlock) if UnixStream::connect(&socket).is_ok() => break,
            Err(TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(50)),
            Err(TryLockError::Error(error)) => return Err(error),
        }
    }
    Ok(Instance::Other)
}

impl Claim {
    /// Calls `open` whenever somebody opens Fancy again.
    pub fn on_open(self, open: impl Fn() + Send + 'static) {
        thread::spawn(move || {
            // All of it moves here. Otherwise the lock would end with this function.
            let claim = self;
            for caller in claim.listener.incoming() {
                match caller {
                    Ok(_) => open(),
                    Err(_) => thread::sleep(Duration::from_secs(1)),
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempDir;
    use std::sync::mpsc::channel;

    #[test]
    fn a_second_copy_steps_back_and_wakes_the_first() {
        let dir = TempDir::new();
        let Instance::Only(first) = claim(dir.path()).unwrap() else { panic!("nothing else runs") };
        let (tell, told) = channel();
        first.on_open(move || tell.send(()).unwrap());
        assert!(matches!(claim(dir.path()).unwrap(), Instance::Other));
        told.recv_timeout(Duration::from_secs(5)).unwrap();
    }

    #[test]
    fn a_copy_that_crashed_is_not_in_the_way() {
        let dir = TempDir::new();
        drop(claim(dir.path()).unwrap());
        assert!(dir.path().join("open.sock").exists());
        assert!(matches!(claim(dir.path()).unwrap(), Instance::Only(_)));
    }
}
