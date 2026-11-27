//! Opening a project-controlled file for reading without ever blocking on it.

use std::fs::File;
use std::io;
use std::path::Path;

/// Opens a regular file for reading. A FIFO, device or directory is refused, and on Unix the open
/// itself is non-blocking, so a file swapped for a FIFO after a check cannot hang the caller.
pub fn open_regular_file(path: &Path) -> io::Result<File> {
    let file = open_for_read(path)?;
    if file.metadata()?.is_file() {
        Ok(file)
    } else {
        Err(io::Error::other("not a regular file"))
    }
}

#[cfg(unix)]
fn open_for_read(path: &Path) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    const O_NONBLOCK: i32 = 0o4000;
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    const O_NONBLOCK: i32 = 0x4;
    std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(O_NONBLOCK)
        .open(path)
}

#[cfg(not(unix))]
fn open_for_read(path: &Path) -> io::Result<File> {
    File::open(path)
}
