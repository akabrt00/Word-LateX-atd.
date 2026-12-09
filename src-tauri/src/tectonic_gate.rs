use std::fs::{self, OpenOptions, TryLockError};
use std::path::Path;
use std::process::{Command, Output};
use std::time::{Duration, Instant};

/// A persistent inode shared by Writer instances. Removing it on unlock would
/// let different waiters lock different files. The OS owns the lock lifetime.
pub(super) fn output(cmd: &mut Command, dir: &Path, run: impl FnOnce(&mut Command) -> Result<Output, String>) -> Result<Output, String> {
    if !dir.is_absolute() {
        return Err("Nelze určit osobní adresář pro zámek Tectonicu.".into());
    }
    let lock_error = |e| format!("Zámek kompilátoru Tectonic: {e}");
    fs::create_dir_all(dir).map_err(lock_error)?;
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("tectonic.compile.lock"))
        .map_err(lock_error)?;
    let start = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => break,
            Err(TryLockError::WouldBlock) if start.elapsed() < Duration::from_secs(120) => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(TryLockError::WouldBlock) => {
                return Err("Tectonic již překládá jiný dokument. Zkuste překlad znovu.".into())
            }
            Err(TryLockError::Error(e)) => return Err(lock_error(e)),
        }
    }
    run(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "Process worker for scripts/test-tectonic-concurrency.ps1"]
    fn cached_worker() {
        let project = std::path::PathBuf::from(std::env::var_os("WRITER_GATE_PROJECT").unwrap());
        let gate = project.parent().unwrap().join("gate");
        let mut cmd = Command::new("tectonic");
        cmd.current_dir(&project)
            .args(["-X", "compile", "--only-cached", "main.tex"]);
        let result = output(&mut cmd, &gate, |c| c.output().map_err(|e| e.to_string())).unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let pdf = project.join("main.pdf");
        assert!(fs::read(&pdf).unwrap().starts_with(b"%PDF-"));
        let text = Command::new("pdftotext")
            .arg(pdf)
            .arg("-")
            .output()
            .unwrap();
        assert!(text.status.success());
        assert!(String::from_utf8_lossy(&text.stdout)
            .contains(project.file_name().unwrap().to_str().unwrap()));
    }
}
