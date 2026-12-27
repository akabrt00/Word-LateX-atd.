//! WORD-WYSIWYG-001: the Latin Modern fonts and the hyphenation patterns for a page of Word mode that looks like the PDF.
//! They are read from the TeX that compiles the paper and never shipped with the program (the patterns are GPL).
//! Only names of the lists below are accepted, so nothing the page sends becomes a path.
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The OpenType files LaTeX picks for Latin Modern (tulmr.fd, tulmss.fd, tulmtt.fd): a design size for each size of the text.
const FONTS: &[&str] = &[
    "lmroman5-regular.otf", "lmroman6-regular.otf", "lmroman7-regular.otf", "lmroman8-regular.otf", "lmroman9-regular.otf",
    "lmroman10-regular.otf", "lmroman12-regular.otf", "lmroman17-regular.otf",
    "lmroman5-bold.otf", "lmroman6-bold.otf", "lmroman7-bold.otf", "lmroman8-bold.otf", "lmroman9-bold.otf", "lmroman10-bold.otf", "lmroman12-bold.otf",
    "lmroman7-italic.otf", "lmroman8-italic.otf", "lmroman9-italic.otf", "lmroman10-italic.otf", "lmroman12-italic.otf", "lmroman10-bolditalic.otf",
    "lmromanslant8-regular.otf", "lmromanslant9-regular.otf", "lmromanslant10-regular.otf", "lmromanslant12-regular.otf", "lmromanslant17-regular.otf",
    "lmromanslant10-bold.otf", "lmromancaps10-regular.otf", "lmromancaps10-oblique.otf",
    "lmsans8-regular.otf", "lmsans9-regular.otf", "lmsans10-regular.otf", "lmsans12-regular.otf", "lmsans17-regular.otf",
    "lmsans8-oblique.otf", "lmsans9-oblique.otf", "lmsans10-oblique.otf", "lmsans12-oblique.otf", "lmsans17-oblique.otf",
    "lmsans10-bold.otf", "lmsans10-boldoblique.otf",
    "lmmono8-regular.otf", "lmmono9-regular.otf", "lmmono10-regular.otf", "lmmono12-regular.otf", "lmmono10-italic.otf", "lmmonoslant10-regular.otf",
    "lmmonocaps10-regular.otf", "lmmonocaps10-oblique.otf", "lmmonolt10-bold.otf", "lmmonolt10-boldoblique.otf",
];
const FONT_DIR: &str = "fonts/opentype/public/lm";
/// Widths of the same letters as pdfLaTeX counts them (T1 encoding). The OpenType files round them differently, which moves
/// about one line end in a hundred.
const WIDTHS: &[&str] = &[
    "ec-lmr8.tfm", "ec-lmr10.tfm", "ec-lmr12.tfm", "ec-lmbx10.tfm", "ec-lmbx12.tfm", "ec-lmri10.tfm", "ec-lmri12.tfm", "ec-lmbxi10.tfm",
    "ec-lmcsc10.tfm", "ec-lmtt10.tfm", "ec-lmtt12.tfm",
];
const WIDTHS_DIR: &str = "fonts/tfm/public/lm";
/// The largest Latin Modern text font has about 150 KB.
const FONT_LIMIT: u64 = 2 * 1024 * 1024;

/// A language of the paper: the patterns and exceptions as plain lists, and the file TeX itself reads when the lists are missing.
struct Patterns { language: &'static str, lists: Option<(&'static str, &'static str)>, dir: &'static str, tex: &'static str }
const TXT_DIR: &str = "tex/generic/hyph-utf8/patterns/txt";
const HYPHENATION: &[Patterns] = &[
    Patterns { language: "czech", lists: Some(("hyph-cs.pat.txt", "hyph-cs.hyp.txt")), dir: "tex/generic/hyph-utf8/patterns/tex", tex: "hyph-cs.tex" },
    Patterns { language: "slovak", lists: Some(("hyph-sk.pat.txt", "hyph-sk.hyp.txt")), dir: "tex/generic/hyph-utf8/patterns/tex", tex: "hyph-sk.tex" },
    // `english` of babel and polyglossia are the patterns of plain TeX, not hyph-en-us.
    Patterns { language: "english", lists: None, dir: "tex/generic/hyphen", tex: "hyphen.tex" },
];
const PATTERNS_LIMIT: u64 = 1024 * 1024;

const NO_TEX: &str = "Vzhled jako PDF potřebuje nainstalovaný LaTeX. Na tomto počítači není.";

#[derive(Serialize)]
pub(crate) struct Hyphenation { patterns: String, exceptions: String }

/// The engine a compile starts. Like `Command` it is looked for on PATH (the bundled LaTeX puts itself first there),
/// but never in the current folder.
fn engine(path: &std::ffi::OsStr) -> Option<PathBuf> {
    let dirs: Vec<PathBuf> = std::env::split_paths(path).filter(|d| d.is_absolute()).collect();
    ["xelatex", "pdflatex"].iter().find_map(|name| dirs.iter().map(|d| d.join(format!("{name}{}", std::env::consts::EXE_SUFFIX))).find(|p| p.is_file()))
}

/// The folders of TeX files that belong to this engine: TeX Live has texmf-dist next to bin, MiKTeX keeps them in its root.
fn beside(engine: &Path, below: &str, name: &str) -> Option<PathBuf> {
    // On Linux and macOS the engine on PATH is usually a link into the installation.
    let real = if cfg!(windows) { engine.to_path_buf() } else { engine.canonicalize().ok()? };
    real.ancestors().skip(1).take(4).flat_map(|dir| [dir.join("texmf-dist"), dir.to_path_buf()])
        .map(|root| root.join(below).join(name)).find(|p| p.is_file())
}

/// TeX's own search, for an installation with another layout or files the user has added.
fn ask_kpsewhich(engine: &Path, name: &str) -> Option<PathBuf> {
    let dir = engine.parent()?;
    let mut cmd = crate::tool_command(dir.join(format!("kpsewhich{}", std::env::consts::EXE_SUFFIX)));
    // It looks into the folder it runs in first, so that must not be the project.
    cmd.arg(name).current_dir(dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let out = crate::compile_run::Run::with_limit(Duration::from_secs(10)).output(&mut cmd, "kpsewhich").ok().filter(|o| o.status.success())?;
    let found = PathBuf::from(crate::bundled_tex::text(&out.stdout).lines().next()?.trim());
    (found.is_absolute() && found.is_file() && found.file_name().is_some_and(|f| f.eq_ignore_ascii_case(name))).then_some(found)
}

/// Where a file of the lists above is. What was found is remembered until the app closes; what was not, for a minute only,
/// so that a LaTeX installed meanwhile is noticed.
fn find(below: &str, name: &str) -> Option<PathBuf> {
    static KNOWN: OnceLock<Mutex<HashMap<String, (Option<PathBuf>, Instant)>>> = OnceLock::new();
    let known = KNOWN.get_or_init(Default::default);
    if let Some((found, at)) = known.lock().ok().and_then(|k| k.get(name).cloned()) {
        match found {
            Some(path) if path.is_file() => return Some(path),
            None if at.elapsed() < Duration::from_secs(60) => return None,
            _ => {}
        }
    }
    let engine = engine(&std::env::var_os("PATH")?)?;
    let found = beside(&engine, below, name).or_else(|| ask_kpsewhich(&engine, name));
    if let Ok(mut k) = known.lock() { k.insert(name.to_string(), (found.clone(), Instant::now())); }
    found
}

fn read(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    let error = |e: std::io::Error| format!("Soubor LaTeXu {} nejde přečíst: {e}", path.display());
    std::fs::File::open(path).map_err(error)?.take(limit + 1).read_to_end(&mut bytes).map_err(error)?;
    if bytes.len() as u64 > limit { return Err(format!("Soubor LaTeXu {} je neobvykle velký.", path.display())); }
    Ok(bytes)
}

fn font(name: &str) -> Result<Vec<u8>, String> {
    let name = FONTS.iter().chain(WIDTHS).find(|f| **f == name).ok_or("Toto písmo stránka nepoužívá.")?;
    let widths = name.ends_with(".tfm");
    let path = find(if widths { WIDTHS_DIR } else { FONT_DIR }, name).ok_or_else(|| missing(&format!("písmo Latin Modern ({name})")))?;
    let bytes = read(&path, FONT_LIMIT)?;
    if !(if widths { whole_widths(&bytes) } else { whole_font(&bytes) }) {
        return Err(format!("Písmo {name} v LaTeXu na tomto počítači je poškozené. Přeinstalujte v LaTeXu balíček lm."));
    }
    Ok(bytes)
}

fn number(bytes: &[u8], at: usize, size: usize) -> usize {
    bytes.get(at..at + size).map_or(usize::MAX, |b| b.iter().fold(0, |n, b| n << 8 | usize::from(*b)))
}

/// A .tfm begins with its own length in words of four bytes, then the lengths of its tables, which give the same sum.
fn whole_widths(bytes: &[u8]) -> bool {
    if bytes.len() < 24 || number(bytes, 0, 2) * 4 != bytes.len() { return false; }
    let of = |i: usize| number(bytes, i * 2, 2);
    of(2) <= of(3) && of(3) < 256 && 6 + of(1) + (of(3) + 1 - of(2)) + (4..12).map(of).sum::<usize>() == of(0)
}

/// An OpenType file lists its tables at the start; in one that was cut off some of them would lie behind its end.
fn whole_font(bytes: &[u8]) -> bool {
    let tables = number(bytes, 4, 2);
    bytes.starts_with(b"OTTO") && bytes.len() >= 12 && (1..=64).contains(&tables)
        && (0..tables).map(|i| 12 + i * 16).all(|at| number(bytes, at + 8, 4).saturating_add(number(bytes, at + 12, 4)) <= bytes.len())
}

fn missing(what: &str) -> String {
    if std::env::var_os("PATH").and_then(|p| engine(&p)).is_none() { return crate::bundled_tex::problem().unwrap_or_else(|| NO_TEX.into()); }
    format!("V LaTeXu na tomto počítači chybí {what}.")
}

fn lines(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).split_whitespace().collect::<Vec<_>>().join("\n")
}

/// The words between the braces of `\name{…}` in a file of patterns, without comments.
fn group(text: &str, name: &str) -> String {
    let text = text.lines().map(|l| l.split('%').next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    let inside = text.split_once(&format!("\\{name}")).and_then(|(_, rest)| rest.trim_start().strip_prefix('{')).and_then(|rest| rest.split_once('}'));
    inside.map(|(words, _)| lines(words.as_bytes())).unwrap_or_default()
}

fn hyphenation(language: &str) -> Result<Hyphenation, String> {
    let of = HYPHENATION.iter().find(|h| h.language == language).ok_or("Pro tento jazyk stránka dělení slov nemá.")?;
    if let Some((patterns, exceptions)) = of.lists {
        if let Some(path) = find(TXT_DIR, patterns) {
            let patterns = lines(&read(&path, PATTERNS_LIMIT)?);
            // A language without exceptions has an empty file, or none.
            let exceptions = find(TXT_DIR, exceptions).map(|p| read(&p, PATTERNS_LIMIT)).transpose()?.map(|b| lines(&b)).unwrap_or_default();
            if !patterns.is_empty() { return Ok(Hyphenation { patterns, exceptions }); }
        }
    }
    let path = find(of.dir, of.tex).ok_or_else(|| missing("dělení slov"))?;
    let text = String::from_utf8_lossy(&read(&path, PATTERNS_LIMIT)?).into_owned();
    let found = Hyphenation { patterns: group(&text, "patterns"), exceptions: group(&text, "hyphenation") };
    if found.patterns.is_empty() { return Err(format!("Soubor LaTeXu {} nemá vzory dělení slov.", path.display())); }
    Ok(found)
}

/// The bytes of one font of the page, for `new FontFace`, or of its widths (.tfm).
#[tauri::command]
pub(crate) async fn lab_tex_font(name: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || font(&name)).await.map_err(|e| e.to_string())?.map(tauri::ipc::Response::new)
}

/// Patterns and exceptions, one on a line; without a language the Czech ones.
#[tauri::command]
pub(crate) async fn lab_hyphenation(language: Option<String>) -> Result<Hyphenation, String> {
    tauri::async_runtime::spawn_blocking(move || hyphenation(language.as_deref().unwrap_or("czech"))).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn installed() -> bool {
        let there = std::env::var_os("PATH").and_then(|p| engine(&p)).is_some();
        if !there { eprintln!("SKIP: LaTeX is not on PATH"); }
        there
    }
    fn put(path: PathBuf) -> PathBuf {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "x").unwrap();
        path
    }

    #[test]
    fn only_names_of_the_list_are_looked_for() {
        for bad in ["", "lmroman12-regular", "LMRoman12-Regular.otf", "../lmroman12-regular.otf", r"C:\Windows\win.ini", "lmroman12-regular.otf\0", "cmr10.pfb"] {
            assert_eq!(font(bad).unwrap_err(), "Toto písmo stránka nepoužívá.", "{bad}");
        }
        for bad in ["", "Czech", "../czech", "german"] { assert!(hyphenation(bad).is_err(), "{bad}"); }
        let mut names = FONTS.to_vec();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), FONTS.len());
        assert!(WIDTHS.iter().all(|f| f.starts_with("ec-lm") && f.ends_with(".tfm") && f.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')));
        assert!(FONTS.iter().all(|f| f.ends_with(".otf") && f.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')));
    }

    #[test]
    fn files_are_found_beside_the_engine_in_both_layouts() {
        let dir = tempfile::tempdir().unwrap();
        // On macOS and Linux the temporary folder may be a link.
        let root = if cfg!(windows) { dir.path().to_path_buf() } else { dir.path().canonicalize().unwrap() };
        let exe = |d: &Path| put(d.join(format!("xelatex{}", std::env::consts::EXE_SUFFIX)));
        let live = exe(&root.join("live/bin/windows"));
        let font = put(root.join("live/texmf-dist").join(FONT_DIR).join("lmroman12-regular.otf"));
        assert_eq!(beside(&live, FONT_DIR, "lmroman12-regular.otf"), Some(font));
        assert_eq!(beside(&live, FONT_DIR, "lmroman8-regular.otf"), None);
        let miktex = exe(&root.join("MiKTeX/miktex/bin/x64"));
        let font = put(root.join("MiKTeX").join(FONT_DIR).join("lmroman12-regular.otf"));
        assert_eq!(beside(&miktex, FONT_DIR, "lmroman12-regular.otf"), Some(font));
        // The first LaTeX on PATH is the one a compile starts; a relative folder of PATH is not trusted.
        let path = std::env::join_paths([Path::new("."), miktex.parent().unwrap(), live.parent().unwrap()]).unwrap();
        assert_eq!(engine(&path), Some(miktex));
        assert_eq!(engine(std::env::join_paths([Path::new("bin")]).unwrap().as_os_str()), None);
    }

    #[test]
    fn a_file_of_patterns_is_read_without_comments() {
        let text = "% \\patterns{no}\n\\patterns{ % type <return>\n.a2 % x\n.b2\n}\n\\hyphenation{ab-cd\n}\n";
        assert_eq!(group(text, "patterns"), ".a2\n.b2");
        assert_eq!(group(text, "hyphenation"), "ab-cd");
        assert_eq!(group("\\patterns{.a2", "patterns"), "");
        assert_eq!(group("nic", "patterns"), "");
    }

    #[test]
    fn a_damaged_font_is_refused() {
        // One character: 2 words of header, 1 of characters, 2 widths, 1 height, 1 depth, 1 italic correction, 7 parameters.
        let mut widths: Vec<u8> = [6 + 2 + 1 + 2 + 1 + 1 + 1 + 7, 2, 65, 65, 2, 1, 1, 1, 0, 0, 0, 7].iter().flat_map(|n: &u16| n.to_be_bytes()).collect();
        widths.resize(21 * 4, 0);
        assert!(whole_widths(&widths));
        assert!(!whole_widths(&widths[..80]) && !whole_widths(&widths[..10]) && !whole_widths(b""));
        for at in 0..24 { let mut bad = widths.clone(); bad[at] ^= 1; assert!(!whole_widths(&bad), "{at}"); }
        let mut font = b"OTTO\0\x01\0\0\0\0\0\0CFF \0\0\0\0\0\0\0\x1c\0\0\0\x04".to_vec();
        font.extend(b"data");
        assert!(whole_font(&font));
        assert!(!whole_font(&font[..31]) && !whole_font(&font[..20]) && !whole_font(b"OTTO") && !whole_font(b"") && !whole_font(b"<html>"));
    }

    #[test]
    fn a_file_over_the_limit_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a");
        std::fs::write(&path, b"12345").unwrap();
        assert_eq!(read(&path, 5).unwrap(), b"12345");
        assert!(read(&path, 4).is_err());
    }

    #[test]
    fn every_font_of_the_list_comes_from_the_installed_latex() {
        if !installed() { return; }
        let start = Instant::now();
        for name in FONTS {
            let bytes = font(name).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert!(bytes.starts_with(b"OTTO") && bytes.len() > 20_000, "{name}: {}", bytes.len());
        }
        for name in WIDTHS { font(name).unwrap_or_else(|e| panic!("{name}: {e}")); }
        eprintln!("{} fonts in {:?}", FONTS.len(), start.elapsed());
        let known = Instant::now();
        font(FONTS[0]).unwrap();
        eprintln!("one font again in {:?}", known.elapsed());
    }

    #[test]
    fn patterns_of_every_language_come_from_the_installed_latex() {
        if !installed() { return; }
        let czech = hyphenation("czech").unwrap();
        assert!(czech.patterns.lines().count() > 3000 && czech.patterns.starts_with(".a2\n") && czech.exceptions.contains("úhlo-příč-ka"), "{}", czech.patterns.len());
        let slovak = hyphenation("slovak").unwrap();
        assert!(slovak.patterns.lines().count() > 1000);
        let english = hyphenation("english").unwrap();
        assert!(english.patterns.lines().count() > 4000 && english.patterns.starts_with(".ach4\n") && english.exceptions.contains("as-so-ciate"));
        assert!([&czech, &slovak, &english].iter().all(|h| !h.patterns.contains(['%', '\\', '{', '}', ' '])));
        // The file TeX reads says the same as the plain list.
        let path = find("tex/generic/hyph-utf8/patterns/tex", "hyph-cs.tex").unwrap();
        assert_eq!(group(&String::from_utf8(read(&path, PATTERNS_LIMIT).unwrap()).unwrap(), "patterns"), czech.patterns);
    }

    #[test]
    fn kpsewhich_finds_the_same_font() {
        if !installed() { return; }
        let engine = engine(&std::env::var_os("PATH").unwrap()).unwrap();
        let asked = ask_kpsewhich(&engine, "lmroman12-regular.otf").unwrap();
        assert_eq!(std::fs::read(asked).unwrap(), font("lmroman12-regular.otf").unwrap());
        assert_eq!(ask_kpsewhich(&engine, "lmroman12-neexistuje.otf"), None);
    }
}
