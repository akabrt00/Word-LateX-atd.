//! The LaTeX that ships in the folder `latex` next to the program, so that nothing else has to be installed.
//! Built by WORD-TEX-001/build-latex.py. Without the folder nothing changes: the program looks for TeX on PATH as before.
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The temporary folder for biber, or why the bundled LaTeX cannot be used.
static ACTIVE: OnceLock<Result<PathBuf, String>> = OnceLock::new();

/// True when the bundled LaTeX is in use. Other TeX programs on the computer are then left alone.
pub(crate) fn active() -> bool {
    matches!(ACTIVE.get(), Some(Ok(_)))
}

/// biber copies the sources there, and cannot open the copy under letters such as "ž".
pub(crate) fn temp() -> Option<&'static Path> {
    ACTIVE.get()?.as_ref().ok().map(PathBuf::as_path)
}

/// What TeX programs write: UTF-8, or on Windows the code page of the computer (paths in SyncTeX files).
pub(crate) fn text(bytes: &[u8]) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) { return text.to_string(); }
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn MultiByteToWideChar(page: u32, flags: u32, from: *const u8, len: i32, to: *mut u16, size: i32) -> i32;
        }
        if let Ok(len) = i32::try_from(bytes.len()) {
            let mut wide = vec![0u16; bytes.len()];
            // SAFETY: both buffers hold `len` items, and no Windows code page gives more UTF-16 units than it has bytes.
            let n = unsafe { MultiByteToWideChar(0, 0, bytes.as_ptr(), len, wide.as_mut_ptr(), len) };
            if n > 0 { return String::from_utf16_lossy(&wide[..n as usize]); }
        }
    }
    String::from_utf8_lossy(bytes).into_owned()
}

/// Why the bundled LaTeX is there but cannot be used.
pub(crate) fn problem() -> Option<String> {
    ACTIVE.get()?.as_ref().err().cloned()
}

/// TeX reads its own path as a search expression and cannot find its files under letters outside ASCII ("Novák").
fn safe(path: &Path) -> bool {
    path.to_str().is_some_and(|p| !p.starts_with(r"\\") && p.chars().all(|c| c.is_ascii_alphanumeric() || r" _-./\:()~+@".contains(c)))
}

/// A folder of our own that TeX can read and write whatever the user is called.
fn work_dir(local: Option<PathBuf>, shared: Option<PathBuf>) -> Option<PathBuf> {
    const NAME: &str = "TUL Writer Hybrid Lab";
    let local = local?;
    if safe(&local) { return Some(local.join(NAME).join("latex")); }
    // Under a name made from the user's own folder, so that two users of one computer do not share it.
    let shared = shared.filter(|p| safe(p))?;
    Some(shared.join(NAME).join(hash(&local)).join("latex"))
}

fn hash(path: &Path) -> String {
    format!("{:x}", Sha256::digest(path.to_string_lossy().to_lowercase().as_bytes()))[..16].to_string()
}

/// The shared folder is open to every user of the computer; what we put there is only for the one who runs the program.
#[cfg(windows)]
fn keep_private(dir: &Path) -> Result<(), String> {
    let user = std::env::var("USERNAME").map_err(|e| e.to_string())?;
    let domain = std::env::var("USERDOMAIN").unwrap_or_default();
    let who = if domain.is_empty() { user } else { format!(r"{domain}\{user}") };
    let out = std::process::Command::new(system32("icacls.exe")).arg(dir).args(["/inheritance:r", "/grant:r", &format!("{who}:(OI)(CI)F")])
        .output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

#[cfg(windows)]
fn system32(program: &str) -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join("System32").join(program)
}

/// A second name for `real` that TeX can read (a Windows junction; needs no administrator).
#[cfg(windows)]
fn link_to(real: &Path, work: &Path) -> Result<PathBuf, String> {
    let link = work.join(format!("link-{}", hash(real)));
    let target = real.canonicalize().map_err(|e| e.to_string())?;
    let leads_there = || link.canonicalize().is_ok_and(|p| p == target);
    if leads_there() { return Ok(link); }
    // A link left from a folder that has moved. remove_dir takes away the link only, never what is behind it.
    let _ = std::fs::remove_dir(&link);
    std::process::Command::new(system32("cmd.exe")).args(["/d", "/c", "mklink", "/J"]).arg(&link).arg(real).output().map_err(|e| e.to_string())?;
    if leads_there() { Ok(link) } else { Err("nepodařilo se připravit cestu bez háčků a čárek".into()) }
}

#[cfg(windows)]
fn prepare(real: &Path) -> Result<(PathBuf, Vec<(&'static str, String)>), String> {
    let dir = |var| std::env::var_os(var).map(PathBuf::from);
    let work = work_dir(dir("LOCALAPPDATA"), dir("ProgramData")).ok_or("chybí složka pro pomocné soubory")?;
    let in_shared = !dir("LOCALAPPDATA").is_some_and(|p| safe(&p));
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    if in_shared { keep_private(work.parent().unwrap_or(&work))?; }
    let tex = if safe(real) { real.to_path_buf() } else { link_to(real, &work)? };
    for sub in ["var", "config", "temp"] { std::fs::create_dir_all(work.join(sub)).map_err(|e| e.to_string())?; }
    let slashes = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let windows = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    // One per copy of the program: two copies can run at the same time.
    let fonts_dir = work.join(format!("fonts-{}", hash(real)));
    std::fs::create_dir_all(&fonts_dir).map_err(|e| e.to_string())?;
    let fonts = fonts_dir.join("fonts.conf");
    let conf = std::fs::read_to_string(real.join("fonts.conf.in")).map_err(|e| e.to_string())?
        .replace("@LATEX@", &slashes(&tex)).replace("@WINDOWS@", &slashes(Path::new(&windows)));
    if std::fs::read_to_string(&fonts).ok().as_deref() != Some(&conf) { std::fs::write(&fonts, conf).map_err(|e| e.to_string())?; }
    let bin = tex.join("bin").join("windows");
    Ok((work.join("temp"), vec![
        ("PATH", format!("{};{}", bin.display(), std::env::var("PATH").unwrap_or_default())),
        ("TEXMFVAR", slashes(&work.join("var"))),
        ("TEXMFCONFIG", slashes(&work.join("config"))),
        ("FONTCONFIG_PATH", slashes(&fonts_dir)),
        ("FONTCONFIG_FILE", slashes(&fonts)),
        // biber unpacks itself to the temporary folder and fails when its path has letters outside ASCII.
        ("PAR_GLOBAL_TEMP", work.join("biber").to_string_lossy().into_owned()),
    ]))
}

/// Called once at startup, before any other thread runs.
pub(crate) fn start() {
    #[cfg(windows)]
    {
        let Some(real) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("latex"))) else { return };
        if !real.join(r"bin\windows\xelatex.exe").is_file() { return; }
        let _ = ACTIVE.set(prepare(&real).map(|(temp, vars)| {
            // Settings of another TeX on the computer would mix the two.
            for var in ["TEXMFCNF", "TEXMFDIST", "TEXMFROOT", "TEXMFMAIN", "TEXMFSYSVAR", "TEXMFSYSCONFIG", "TEXMFDBS", "TEXMF", "TEXINPUTS", "TEXFORMATS", "FC_CACHEDIR"] {
                std::env::remove_var(var);
            }
            for (var, value) in vars { std::env::set_var(var, value); }
            temp
        }).map_err(|e| format!("Přibalený LaTeX nejde použít: {e}.")));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_from_tex_are_read_in_both_encodings() {
        assert_eq!(text("Input:D:/Novák ž/main.tex".as_bytes()), "Input:D:/Novák ž/main.tex");
        #[cfg(windows)]
        assert!(text(&[b"Input:D:/Nov".as_slice(), &[0xe1], b"k/main.tex"].concat()).ends_with("k/main.tex"));
        assert!(!text(&[b'N', 0xe1]).is_empty());
    }

    #[test]
    fn letters_outside_ascii_are_not_safe_for_tex() {
        assert!(safe(Path::new(r"C:\Users\Jan Novak (2)\AppData")));
        for bad in [r"C:\Users\Novák", r"C:\a,b", r"C:\a;b", r"C:\{x}", r"C:\$HOME", r"\\server\share", r"C:\50%"] { assert!(!safe(Path::new(bad)), "{bad}"); }
    }

    #[test]
    fn the_working_folder_is_always_readable_by_tex() {
        let work = |l: &str, s: &str| work_dir(Some(l.into()), Some(s.into()));
        assert_eq!(work(r"C:\Users\jan\AppData\Local", r"C:\ProgramData").unwrap(), PathBuf::from(r"C:\Users\jan\AppData\Local").join("TUL Writer Hybrid Lab").join("latex"));
        let other = work(r"C:\Users\Novák\AppData\Local", r"C:\ProgramData").unwrap();
        assert!(safe(&other) && other.starts_with(r"C:\ProgramData"));
        assert_ne!(other, work(r"C:\Users\Dvořák\AppData\Local", r"C:\ProgramData").unwrap());
        assert!(work(r"C:\Users\Novák\AppData\Local", r"C:\Dáta").is_none());
    }

    #[test]
    #[cfg(windows)]
    fn a_link_leads_to_the_folder_and_follows_it_when_it_moves() {
        let dir = tempfile::tempdir().unwrap();
        let (real, work) = (dir.path().join("Novák ž"), dir.path().join("work"));
        std::fs::create_dir_all(&real).unwrap();
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(real.join("a.txt"), "1").unwrap();
        let link = link_to(&real, &work).unwrap();
        assert!(!safe(&real) && link.file_name().is_some_and(|n| n.to_string_lossy().is_ascii()));
        assert_eq!(std::fs::read_to_string(link.join("a.txt")).unwrap(), "1");
        assert_eq!(link_to(&real, &work).unwrap(), link);
        // The folder is gone and made again: the old link is replaced and the files stay.
        std::fs::rename(&real, dir.path().join("jinde")).unwrap();
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("a.txt"), "2").unwrap();
        assert_eq!(std::fs::read_to_string(link_to(&real, &work).unwrap().join("a.txt")).unwrap(), "2");
        assert_eq!(std::fs::read_to_string(dir.path().join("jinde").join("a.txt")).unwrap(), "1");
        std::fs::remove_dir(&link).unwrap();
    }
}
