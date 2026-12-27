use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};
use tauri::State;
use tree_sitter::{Node, Parser};

const PNG_HASH: &str = "ec4dc7a794ba2b8161eda63163dd7c699e5b45e174999238eab2e3d84a5d2b42";
const WIDTH_BP: f64 = 120.00586799501868;
const HEIGHT_BP: f64 = 80.00390535491906;
const COMMAND: &str = r"\includegraphics";
const CHAPTER: &str = "chapter.tex";
const PNG: &str = "grid.png";
const MAIN: &[u8] = include_bytes!("../../../fixture/main.tex");
// ---- WORD-TULTHESIS-001: the bundled TUL thesis template with the text in chapter.tex. ----
/// What the preamble of the thesis `main.tex` contains besides comments and the class line.
const THESIS_PREAMBLE: &[&str] = &[r"\input{nastaveni/balicky}", r"\input{nastaveni/udaje}"];
/// Unchanged files of the bundled template (resources/templates/thesis-tul.zip), with their SHA-256.
const THESIS_FILES: &[(&str, &str, &str)] = &[
    ("", "tulthesis.cls", "bfd8b65631d3258d235bf8fb233122368f852181165952058fd668f7f403d456"),
    ("", "tul.sty", "0c33e5d008d7bae63239d0293a0a56cae4cc3c68685b407c2e3d83c7d6f380be"),
    ("sablona", "tulthesis.cls", "82f9fa584c2dcd31444b26c062efae8168ba6ceda18e04f65674e53cdf02d061"),
    ("sablona", "tul.sty", "d261502a92bef781bf1cd9070d65292d202ced9fa80c12f7b954d3c31583fe96"),
    ("nastaveni", "balicky.tex", "d95973c38ba4f17858de2b5808e672bd882d3004f780b6cccc4ce29e95c2abfa"),
    ("nastaveni", "cesty-loga.tex", "9bfdd9a027c9f632ca7b3bb9adbeac647525b6ec1277537f33acf16e76fe8461"),
];
/// Commands that could change what the text of the chapter means; not allowed in the author's own files.
const REDEFINING: &[&str] = &[
    "def", "edef", "gdef", "xdef", "let", "futurelet", "catcode", "active", "newcommand", "renewcommand", "providecommand",
    "DeclareRobustCommand", "NewDocumentCommand", "RenewDocumentCommand", "newenvironment", "renewenvironment",
    "makeatletter", "csname", "expandafter", "write", "openout", "openin", "read", "input", "include", "usepackage",
    "RequirePackage", "directlua", "special", "scantokens", "everypar", "AtBeginDocument", "AddToHook", "endinput",
];

/// Every command word in `text` (comments left out).
fn harmless(text: &str) -> bool {
    !text.contains("^^")
        && text.lines().all(|line| {
            let line = line.trim();
            line.starts_with('%')
                || line.split('\\').skip(1).all(|part| {
                    let name: String = part.chars().take_while(char::is_ascii_alphabetic).collect();
                    !REDEFINING.contains(&name.as_str())
                })
        })
}
/// `main.tex` of a thesis: the template's own preamble (any faculty and type), and one `\input{chapter}` in the body.
fn thesis_main(main: &str) -> bool {
    let main = main.trim_start_matches('\u{feff}');
    let Some((preamble, body)) = main.split_once(r"\begin{document}") else { return false };
    let mut lines = preamble.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('%'));
    let class = lines.next().and_then(|l| l.strip_prefix(r"\documentclass[")?.strip_suffix("]{tulthesis}"));
    if !class.is_some_and(|c| c.len() <= 12 && c.bytes().all(|b| b.is_ascii_uppercase() || b == b',')) || !lines.eq(THESIS_PREAMBLE.iter().copied()) {
        return false;
    }
    let input = r"\input{chapter}";
    body.lines().filter(|l| l.trim() == input).count() == 1
        && harmless(&body.lines().filter(|l| l.trim() != input).collect::<Vec<_>>().join("\n"))
}
fn thesis_project(root: &Path, main: &[u8]) -> Result<bool, String> {
    let Some(text) = std::str::from_utf8(main).ok().filter(|t| t.contains("{tulthesis}")) else { return Ok(false) };
    if !thesis_main(text) {
        return Err("Nastavení v main.tex se liší od šablony TUL. Word režim ho neumí bezpečně upravovat.".into());
    }
    for (dir, name, hash) in THESIS_FILES {
        let folder = if dir.is_empty() { root.to_path_buf() } else { root.join(dir) };
        direct(&folder, true)?;
        if crate::documents::revision(&read_fixed(&folder, name, 256 * 1024)?) != *hash {
            return Err(format!("Soubor šablony TUL {name} byl změněn. Word režim ho neumí bezpečně upravovat."));
        }
    }
    let data = root.join("nastaveni");
    if !std::str::from_utf8(&read_fixed(&data, "udaje.tex", 64 * 1024)?).is_ok_and(harmless) {
        return Err("Soubor nastaveni/udaje.tex obsahuje vlastní příkazy. Word režim ho neumí bezpečně upravovat.".into());
    }
    Ok(true)
}

/// The projects Word mode may open: the approved test copy, and the copies this app unpacked from a ZIP.
#[derive(Default)]
pub(crate) struct LabRoot {
    fixture: Option<PathBuf>,
    /// The folder and when it was made: another folder put to the same place later is not the copy this app made.
    imported: std::sync::Mutex<Vec<(PathBuf, String)>>,
    list: std::sync::OnceLock<PathBuf>,
}

impl LabRoot {
    pub(crate) fn from_args() -> Self {
        let args: Vec<_> = std::env::args_os().collect();
        Self::only(
            args.windows(2)
                .find(|w| w[0] == "--hybrid-fixture")
                .and_then(|w| approved_root(Path::new(&w[1])).ok()),
        )
    }
    fn only(fixture: Option<PathBuf>) -> Self {
        Self { fixture, ..Self::default() }
    }
    /// The imported copies are remembered in the app's own settings folder, never in the project.
    pub(crate) fn load(&self, list: PathBuf) {
        let known: Vec<(PathBuf, String)> = fs::read(&list).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or_default();
        *self.imported.lock().unwrap_or_else(|e| e.into_inner()) = known;
        let _ = self.list.set(list);
    }
    pub(crate) fn remember(&self, project: &Path) {
        let Ok(root) = approved_root(project) else { return };
        let mut known = self.imported.lock().unwrap_or_else(|e| e.into_inner());
        known.retain(|(p, made)| *p != root && made_at(p).as_ref() == Some(made));
        let Some(made) = made_at(&root) else { return };
        known.push((root, made));
        if let (Some(list), Ok(data)) = (self.list.get(), serde_json::to_vec(&*known)) {
            if let Some(dir) = list.parent() { let _ = fs::create_dir_all(dir); }
            let _ = fs::write(list, data);
        }
    }
    fn allows(&self, root: &Path) -> bool {
        self.fixture.as_deref() == Some(root) || self.imported.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|(p, made)| p == root && made_at(p).as_ref() == Some(made))
    }
    /// WORD-START-002: a thesis the wizard of this Lab made before it remembered its projects is remembered when opened.
    fn adopt(&self, root: &str, documents: Option<&Path>) {
        let (Ok(root), Some(documents)) = (approved_root(Path::new(root)), documents) else { return };
        if !self.allows(&root) && wizard_thesis(&root, documents) {
            self.remember(&root);
        }
    }
}

/// A folder straight in the Lab's documents folder with the wizard's `.tulwriter/project.json` for the TUL thesis.
/// Only the Lab's own documents folder counts, so a real thesis elsewhere stays out of Word mode.
fn wizard_thesis(root: &Path, documents: &Path) -> bool {
    let Ok(documents) = approved_root(documents) else { return false };
    if root.parent() != Some(documents.as_path()) {
        return false;
    }
    let dir = root.join(".tulwriter");
    if direct(&dir, true).is_err() {
        return false;
    }
    read_fixed(&dir, "project.json", 16 * 1024)
        .ok()
        .and_then(|data| serde_json::from_slice::<serde_json::Value>(&data).ok())
        // WORD-TEMPL-001a: the semester work and the blank document of the wizard as well; WORD-SLIDES-001: and the presentation.
        .is_some_and(|json| matches!(json.get("template").and_then(|t| t.as_str()), Some("tul-thesis" | "tul-semester" | "tul-presentation" | "blank")))
}

/// WORD-HINT-001: why Word mode does not open a project, as a code the window explains in words:
/// `WORD_UNSUPPORTED:template:<id>` (a project of another template of this app), `WORD_UNSUPPORTED:outside`
/// (a TUL thesis outside the Lab's documents folder) or `WORD_UNSUPPORTED:other`.
fn refusal(root: &Path) -> String {
    match project_setting(root, "template").as_deref() {
        Some("tul-thesis") => "WORD_UNSUPPORTED:outside".into(),
        Some(id) if !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') => {
            format!("WORD_UNSUPPORTED:template:{id}")
        }
        _ => "WORD_UNSUPPORTED:other".into(),
    }
}

fn made_at(dir: &Path) -> Option<String> {
    let made = fs::metadata(dir).ok().filter(|m| m.is_dir())?.created().ok()?;
    Some(made.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos().to_string())
}

fn direct(path: &Path, directory: bool) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|_| "Testovací soubor chybí.")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("Odkaz nebo junction není povolen.".into());
        }
    }
    if meta.file_type().is_symlink()
        || if directory {
            !meta.is_dir()
        } else {
            !meta.is_file()
        }
    {
        return Err("Neplatný typ cesty.".into());
    }
    Ok(())
}

fn approved_root(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Testovací cesta musí být absolutní.".into());
    }
    for p in path.ancestors() {
        direct(p, true)?;
    }
    path.canonicalize().map_err(|e| e.to_string())
}

fn read_fixed(root: &Path, name: &str, limit: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let path = root.join(name);
    direct(&path, false)?;
    if path.canonicalize().map_err(|e| e.to_string())?.parent() != Some(root) {
        return Err("Soubor je mimo testovací projekt.".into());
    }
    let mut data = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > limit {
        return Err("Testovací soubor překročil limit.".into());
    }
    Ok(data)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Context {
    root: String,
    rel: String,
    source: String,
    disk_revision: String,
    /// WORD-FILES-001: the main file the app compiles; a chapter is shown as a part of it.
    #[serde(default)]
    main: Option<String>,
}

#[derive(Clone, Serialize)]
struct Span {
    from: usize,
    to: usize,
    expected: String,
}
fn span(s: &str, from: usize, to: usize) -> Span {
    Span {
        from: s[..from].encode_utf16().count(),
        to: s[..to].encode_utf16().count(),
        expected: s[from..to].into(),
    }
}

#[derive(Serialize)]
struct Image {
    id: usize,
    command: Span,
    options: Option<Span>,
    path: Option<Span>,
    trim: Option<Span>,
    clip: Option<Span>,
    margins: [f64; 4],
    reason: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Analysis {
    buffer_revision: String,
    images: Vec<Image>,
    blocks: Vec<Block>,
    thesis: bool,
    /// WORD-MAIN-001: the whole paper in one file. Its blocks are made from the source in word-paper.ts.
    paper: bool,
    /// Texts of the author's files the preamble reads: they may change what a command means.
    setup: Vec<String>,
    /// WORD-FILES-001: the main file when `source` is another file of the paper (its text is in `setup` as well).
    main: Option<WorkFile>,
    /// The other files the paper reads, under the names \input uses. Empty when the project may show one file only.
    files: Vec<WorkFile>,
    png: Vec<u8>,
    parse_ms: f64,
    width_bp: f64,
    height_bp: f64,
}

#[derive(Serialize)]
pub(crate) struct WorkFile {
    rel: String,
    text: String,
    /// Why the text cannot be edited on the page of the whole paper.
    problem: Option<String>,
}

fn collect(n: Node, nodes: &mut Vec<(usize, usize)>) {
    if n.kind() == "graphics_include" {
        nodes.push((n.start_byte(), n.end_byte()));
    }
    for child in n.named_children(&mut n.walk()) {
        collect(child, nodes);
    }
}

fn read_dimension(s: &str) -> bool {
    ["bp", "pt", "mm", "cm", "in"].iter().any(|unit| {
        s.strip_suffix(unit)
            .and_then(decimal)
            .is_some_and(|n| n > 0.0 && n <= 10000.0)
    })
}
fn decimal(s: &str) -> Option<f64> {
    if s.is_empty() || !s.bytes().all(|c| c.is_ascii_digit() || c == b'.') {
        return None;
    }
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}

fn parse_graphic(s: &str, id: usize, begin: usize, end: usize) -> Image {
    let mut item = Image {
        id,
        command: span(s, begin, end),
        options: None,
        path: None,
        trim: None,
        clip: None,
        margins: [0.0; 4],
        reason: Some(
            "Podporováno je přímé includegraphics se známým PNG a doslovnými volbami.".into(),
        ),
    };
    let Some(rest) = s[begin..end].strip_prefix(COMMAND) else {
        return item;
    };
    let offset = begin + COMMAND.len();
    let (opt, path) = if let Some(o) = rest.strip_prefix('[') {
        let Some((opts, path)) = o.split_once(']') else {
            return item;
        };
        item.options = Some(span(s, offset + 1, offset + 1 + opts.len()));
        (Some(opts), path)
    } else {
        (None, rest)
    };
    if path != "{grid.png}" {
        return item;
    }
    item.path = Some(span(s, end - PNG.len() - 1, end - 1));
    let mut cursor = offset + 1;
    let mut seen = std::collections::HashSet::new();
    for opt in opt.into_iter().flat_map(|o| o.split(',')) {
        let k = opt.split('=').next().unwrap_or("");
        if !seen.insert(k) {
            return item;
        }
        match k {
            "width" | "height" if opt.split_once('=').is_some_and(|(_, v)| read_dimension(v)) => {}
            "keepaspectratio" if opt == k => {}
            "clip" if opt == k => item.clip = Some(span(s, cursor, cursor + opt.len())),
            "trim" => {
                let Some((_, v)) = opt.split_once('=') else {
                    return item;
                };
                let vals: Option<Vec<_>> = v
                    .split(' ')
                    .map(|x| x.strip_suffix("bp").and_then(decimal))
                    .collect();
                let Some(margins) = vals.and_then(|x| <[f64; 4]>::try_from(x).ok()) else {
                    return item;
                };
                item.margins = margins;
                item.trim = Some(span(s, cursor + 5, cursor + opt.len()));
            }
            "angle" => {
                item.reason = Some("Rotace je pouze pro čtení.".into());
                return item;
            }
            _ => return item,
        }
        cursor += opt.len() + 1;
    }
    if item.trim.is_some() != item.clip.is_some()
        || item.margins[0] + item.margins[2] >= WIDTH_BP
        || item.margins[1] + item.margins[3] >= HEIGHT_BP
    {
        return item;
    }
    item.reason = None;
    item
}

fn mixed_line_ends(disk: &[u8]) -> bool {
    let crlf = disk.windows(2).filter(|pair| *pair == b"\r\n").count();
    let lf = disk.iter().filter(|&&b| b == b'\n').count();
    let cr = disk.iter().filter(|&&b| b == b'\r').count();
    cr != crlf || (crlf != 0 && crlf != lf)
}

/// WORD-FILES-002: the files a file may read, each with the folders TeX looks in inside it. `stack`: the folders of
/// \import and \subfile around the file, the inner first. TeX looks next to the main file and in each of them, so all
/// the places are read; which file is shown is decided in word-files.ts, and an unclear line stays closed.
fn reads_in(text: &str, stack: &[String]) -> Vec<(String, bool, Vec<String>)> {
    let join = |parts: &[&str]| parts.join("/").split('/').filter(|p| !p.is_empty() && *p != ".").collect::<Vec<_>>().join("/");
    let tex = |n: String| if n.ends_with(".tex") || n.ends_with(".sty") { n } else { format!("{n}.tex") };
    let folder = |n: &str| n.rfind('/').map_or(String::new(), |i| n[..i].to_string());
    let with = |first: String| { let mut s = vec![first.clone()]; s.extend(stack.iter().filter(|f| **f != first).cloned()); s };
    let mut out: Vec<(String, bool, Vec<String>)> = Vec::new();
    for (name, package) in crate::tul_build::reads(text) {
        if !package { out.extend(stack.iter().map(|s| (tex(join(&[s, &name])), false, stack.to_vec()))); }
        out.push((name, package, stack.to_vec()));
    }
    let code: String = text.lines().map(|l| l.split('%').next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    for (at, _) in code.match_indices(r"\subfile{") {
        let rest = &code[at + 9..];
        let Some(end) = rest.find('}') else { continue };
        let name = rest[..end].trim();
        for place in std::iter::once(String::new()).chain(stack.iter().cloned()) {
            let file = tex(join(&[&place, name]));
            out.push((file.clone(), false, with(folder(&file))));
        }
    }
    for command in [r"\import{", r"\subimport{"] {
        for (at, _) in code.match_indices(command) {
            let rest = &code[at + command.len()..];
            let Some(end) = rest.find('}') else { continue };
            let (dir, rest) = (rest[..end].trim(), &rest[end + 1..]);
            let Some(name) = rest.strip_prefix('{').and_then(|r| r.find('}').map(|e| r[..e].trim())) else { continue };
            let dir = if command == r"\import{" { join(&[dir]) } else { join(&[stack.first().map_or("", |s| s.as_str()), dir]) };
            out.push((tex(join(&[&dir, name])), false, with(dir)));
        }
    }
    out.retain(|(n, _, s)| !n.starts_with('/') && !n.contains(':') && !n.split('/').any(|p| p == "..") && !s.iter().any(|f| f.split('/').any(|p| p == "..")));
    out
}

/// Windows opens a file under a name in other letters; the window knows files by the name on the disk.
fn same_name(root: &Path, path: &Path, name: &str) -> bool {
    match (root.canonicalize(), path.canonicalize()) {
        (Ok(root), Ok(path)) => path.strip_prefix(&root).is_ok_and(|p| p.to_string_lossy().replace('\\', "/") == name),
        _ => false,
    }
}

/// Why Word mode cannot edit a file, or its text.
fn paper_text(data: &[u8]) -> Result<&str, String> {
    if data.len() > 128 * 1024 {
        return Err("Soubor je větší než 128 KB. Word režim ho zatím neotevře.".into());
    }
    std::str::from_utf8(data).ok().filter(|_| !mixed_line_ends(data)).ok_or_else(|| "Soubor není v UTF-8 nebo má smíšené konce řádků. Word režim ho neotevře.".into())
}
fn paper_main(root: &Path, rel: &str) -> bool {
    !rel.contains(['/', '\\', ':']) && rel.ends_with(".tex") && (crate::tul_build::is_thesis(root, rel) || article_main(root, rel) || slides_main(root, rel))
}
/// A string setting of `.tulwriter/project.json` (the wizard writes it), or None.
fn project_setting(root: &Path, key: &str) -> Option<String> {
    let dir = root.join(".tulwriter");
    direct(&dir, true).ok()?;
    let data = read_fixed(&dir, "project.json", 16 * 1024).ok()?;
    serde_json::from_slice::<serde_json::Value>(&data).ok()?.get(key)?.as_str().map(str::to_owned)
}
/// WORD-TEMPL-001a: the main file of a semester work or a blank document the wizard made: the template and main
/// file of project.json, and `\documentclass{article}` (with options) as its first class. Nothing else of `article`.
fn article_main(root: &Path, rel: &str) -> bool {
    matches!(project_setting(root, "template").as_deref(), Some("tul-semester" | "blank"))
        && project_setting(root, "main").as_deref() == Some(rel)
        && read_fixed(root, rel, 128 * 1024).ok().is_some_and(|data| first_class(&String::from_utf8_lossy(&data)) == Some("article"))
}
/// WORD-SLIDES-001: the main file of a presentation the wizard made: the template and main file of project.json, and
/// `\documentclass[…]{tulpresentation}` as its first class. Its frames are read as slides in word-paper.ts.
fn slides_main(root: &Path, rel: &str) -> bool {
    project_setting(root, "template").as_deref() == Some("tul-presentation")
        && project_setting(root, "main").as_deref() == Some(rel)
        && read_fixed(root, rel, 128 * 1024).ok().is_some_and(|data| first_class(&String::from_utf8_lossy(&data)) == Some("tulpresentation"))
}
/// The class of the first `\documentclass[…]{class}` outside comments.
fn first_class(text: &str) -> Option<&str> {
    for line in text.lines() {
        let code = line.char_indices().find(|&(i, c)| c == '%' && !line[..i].ends_with('\\')).map_or(line, |(i, _)| &line[..i]);
        let Some(at) = code.find(r"\documentclass") else { continue };
        let rest = code[at + 14..].trim_start();
        let rest = if let Some(opts) = rest.strip_prefix('[') { opts.split_once(']')?.1.trim_start() } else { rest };
        return rest.strip_prefix('{')?.split_once('}').map(|(class, _)| class.trim());
    }
    None
}
/// WORD-MAIN-001: the main file of a TUL thesis (a ZIP from Overleaf), WORD-FILES-001: or a file it reads. Reads only;
/// what may be edited is decided in word-paper.ts, where everything that is not recognised stays as it is.
/// `whole`: the project may be shown with all its files.
fn analyze_paper(root: &Path, ctx: &Context, whole: bool) -> Result<Analysis, String> {
    let main = if paper_main(root, &ctx.rel) { ctx.rel.as_str() } else {
        ctx.main.as_deref().filter(|m| whole && paper_main(root, m)).ok_or("Word režim otevře hlavní soubor závěrečné práce TUL a semestrální práci, prezentaci nebo prázdný dokument z průvodce.")?
    };
    let main_rel = main.to_string();
    let main_rel = main_rel.as_str();
    let own = main == ctx.rel;
    let rel = ctx.rel.strip_prefix("./").unwrap_or(&ctx.rel);
    if !own && (rel.contains('\\') || rel.contains(':') || !rel.ends_with(".tex") || rel.split('/').any(|p| matches!(p, "" | "." | ".."))) {
        return Err("Word režim otevře hlavní soubor práce a soubory, ze kterých se skládá.".into());
    }
    const LIMIT: u64 = 128 * 1024;
    let too_big = |e: String| if e.contains("limit") { "Soubor je větší než 128 KB. Word režim ho zatím neotevře.".into() } else { e };
    let disk = if own { read_fixed(root, main, LIMIT) } else { read_below(root, rel, LIMIT) }.map_err(too_big)?;
    paper_text(&disk)?;
    if crate::documents::revision(&disk) != ctx.disk_revision {
        return Err("Konflikt: zdroj se změnil na disku.".into());
    }
    if ctx.source.len() > LIMIT as usize {
        return Err("Soubor je větší než 128 KB. Word režim ho zatím neotevře.".into());
    }
    let main_data = if own { Vec::new() } else { read_fixed(root, main, LIMIT).map_err(too_big)? };
    let main_text = if own { ctx.source.as_str() } else { paper_text(&main_data).map_err(|e| format!("{main}: {e}"))? };
    let mut setup = Vec::new();
    let mut files = Vec::new();
    // The whole text, not only the preamble: a file read in the middle can change what the following text means.
    let mut queue: Vec<(String, bool, Vec<String>)> = reads_in(main_text, &[]);
    // A file is read once; what it reads is looked for once for every set of folders around it.
    let mut seen = std::collections::HashSet::new();
    let mut walked: std::collections::HashSet<(String, Vec<String>)> = std::collections::HashSet::new();
    let mut texts: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut part = own;
    while let Some((name, package, stack)) = queue.pop() {
        if seen.len() >= 120 || walked.len() >= 600 { return Err("Práce je rozdělená do příliš mnoha souborů. Word režim ji neotevře.".into()); }
        let name = name.split('/').filter(|p| !p.is_empty() && *p != ".").collect::<Vec<_>>().join("/");
        if matches!(name.as_str(), "tul.sty" | "tulthesis.cls") { continue; }
        if name == rel {
            // The file in the editor: its text there is newer than the one on the disk.
            if !own { part = true; if walked.insert((name.clone(), stack.clone())) { queue.extend(reads_in(&ctx.source, &stack)); } }
            continue;
        }
        if let Some(text) = texts.get(&name) {
            if walked.insert((name, stack.clone())) { let more = reads_in(text, &stack); queue.extend(more); }
            continue;
        }
        if !seen.insert(name.clone()) { continue; }
        let Ok(path) = crate::resolve(&root.to_string_lossy(), &name) else { continue };
        // A package that is not in the project comes with LaTeX itself.
        if !path.is_file() { continue; }
        let data = match read_below(root, &name, 256 * 1024) {
            Ok(data) => data,
            // A place TeX may look in that cannot be read is still a file there: the line that may read it stays closed.
            Err(_) if whole && !package && name.ends_with(".tex") => {
                files.push(WorkFile { rel: name.clone(), text: String::new(), problem: Some("Soubor nejde bezpečně přečíst.".into()) });
                continue;
            }
            Err(_) => return Err(format!("Soubor {name} nejde bezpečně přečíst. Word režim práci neotevře.")),
        };
        let text = String::from_utf8_lossy(&data).into_owned();
        walked.insert((name.clone(), stack.clone()));
        queue.extend(reads_in(&text, &stack));
        if whole && !package && name.ends_with(".tex") {
            let problem = paper_text(&data).err().or_else(|| (!same_name(root, &path, &name)).then(|| "Název souboru má v práci jiná velká a malá písmena než na disku.".into()));
            files.push(WorkFile { rel: name.clone(), text: text.clone(), problem });
        }
        // An ordinary package may use catcodes for its own names; a file of the preamble has no reason to.
        setup.push(if package { text.replace(r"\catcode", "") } else { text.clone() });
        texts.insert(name, text);
    }
    if !part {
        return Err("Tento soubor není součástí textu práce. Upravte ho v LaTeX režimu.".into());
    }
    let main = (!own).then(|| WorkFile { rel: main.into(), text: main_text.into(), problem: None });
    if let Some(main) = &main { setup.push(main.text.clone()); }
    Ok(Analysis {
        buffer_revision: crate::documents::revision(ctx.source.as_bytes()),
        images: Vec::new(),
        blocks: Vec::new(),
        // WORD-TEMPL-001a: a semester work or a blank document starts its headings at \section.
        thesis: crate::tul_build::is_thesis(root, main_rel),
        paper: true,
        setup,
        main,
        files,
        png: Vec::new(),
        parse_ms: 0.0,
        width_bp: WIDTH_BP,
        height_bp: HEIGHT_BP,
    })
}

fn analyze(lab: &LabRoot, ctx: &Context, with_png: bool) -> Result<Analysis, String> {
    let root = approved_root(Path::new(&ctx.root))?;
    // The approved test copies keep the stricter way of their chapter.tex.
    let fixture = lab.fixture.as_ref() == Some(&root);
    if lab.allows(&root) && (!fixture || ctx.rel != CHAPTER) {
        if !fixture { word_support(lab, &root)?; }
        return analyze_paper(&root, ctx, !fixture);
    }
    if !fixture {
        return Err(refusal(&root));
    }
    let disk = read_fixed(&root, CHAPTER, 128 * 1024)?;
    let crlf = disk.windows(2).filter(|pair| *pair == b"\r\n").count();
    let lf = disk.iter().filter(|&&b| b == b'\n').count();
    let cr = disk.iter().filter(|&&b| b == b'\r').count();
    if cr != crlf || (crlf != 0 && crlf != lf) {
        return Err("Smíšené konce řádků jsou jen pro čtení.".into());
    }
    if crate::documents::revision(&disk) != ctx.disk_revision {
        return Err("Konflikt: zdroj se změnil na disku.".into());
    }
    let main = read_fixed(&root, "main.tex", 64 * 1024)?;
    let thesis = thesis_project(&root, &main)?;
    if ctx.source.len() > 128 * 1024 || (!thesis && main != MAIN) {
        return Err("Testovací preambule nebo rozsah zdroje se změnily.".into());
    }
    let png = if thesis { Vec::new() } else { read_fixed(&root, PNG, 64 * 1024)? };
    if !thesis && crate::documents::revision(&png) != PNG_HASH {
        return Err("PNG nemá očekávaný kontrolní součet.".into());
    }
    let start = Instant::now();
    let s = &ctx.source;
    let mut parser = Parser::new();
    parser
        .set_language(&tree_sitter_latex::language())
        .map_err(|e| e.to_string())?;
    let tree = parser.parse(s, None).ok_or("Parser nedokončil analýzu.")?;
    let mut ranges = Vec::new();
    collect(tree.root_node(), &mut ranges);
    let parse_ms = start.elapsed().as_secs_f64() * 1000.0;
    // A fixed fixture admits comments, literal text, and the exact structural forms it uses.
    let trusted = !tree.root_node().has_error()
        && s.trim_start_matches('\u{feff}').lines().all(|line| {
            let line = line.trim();
            !line.contains("^^")
                && (heading_in(line, thesis).is_some()
                    || (thesis && cited(line))
                    || line.starts_with('%')
                    || matches!(line, r"\newpage" | r"\par")
                    || line
                        .strip_prefix(r"\noindent")
                        .is_some_and(|r| r.starts_with(COMMAND) && r.matches('\\').count() == 1)
                    || protected(line)
                    || object_line(line).is_some()
                    || list_line(line)
                    || inline_ok(line, true))
        });
    // The crop preview knows only the fixture's own grid.png.
    let images: Vec<Image> = ranges
        .into_iter()
        .filter(|_| !thesis)
        .enumerate()
        .map(|(id, (a, b))| {
            let mut item = parse_graphic(s, id, a, b);
            if !trusted {
                item.reason = Some("Neúplný nebo neznámý kontext LaTeXu.".into());
            }
            item
        })
        .collect();
    Ok(Analysis {
        buffer_revision: crate::documents::revision(s.as_bytes()),
        blocks: if with_png {
            blocks_in(s, &images, trusted, thesis)
        } else {
            Vec::new()
        },
        thesis,
        paper: false,
        setup: Vec::new(),
        main: None,
        files: Vec::new(),
        images,
        png: if with_png { png } else { Vec::new() },
        parse_ms,
        width_bp: WIDTH_BP,
        height_bp: HEIGHT_BP,
    })
}

#[derive(Deserialize)]
pub(crate) struct Crop {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[derive(Serialize)]
pub(crate) struct Edit {
    from: usize,
    to: usize,
    expected: String,
    insert: String,
}
fn patch(item: &Image, c: &Crop) -> Result<Option<Edit>, String> {
    if let Some(reason) = &item.reason {
        return Err(reason.clone());
    }
    if ![c.x, c.y, c.width, c.height].iter().all(|v| v.is_finite())
        || c.x < 0.0
        || c.y < 0.0
        || c.width < 1.0
        || c.height < 1.0
        || c.x + c.width > 240.0
        || c.y + c.height > 160.0
    {
        return Err("Výřez je mimo ověřený obrázek.".into());
    }
    let margins = [
        c.x * WIDTH_BP / 240.0,
        (160.0 - c.y - c.height) * HEIGHT_BP / 160.0,
        (240.0 - c.x - c.width) * WIDTH_BP / 240.0,
        c.y * HEIGHT_BP / 160.0,
    ];
    if margins
        .iter()
        .zip(item.margins)
        .all(|(a, b)| (a - b).abs() < 0.00001)
    {
        return Ok(None);
    }
    let value = margins.map(|n| format!("{n:.5}bp")).join(" ");
    let make = |r: &Span, insert: String| Edit {
        from: r.from,
        to: r.to,
        expected: r.expected.clone(),
        insert,
    };
    if let Some(trim) = &item.trim {
        return Ok(Some(make(trim, value)));
    }
    if let Some(opts) = &item.options {
        return Ok(Some(make(
            opts,
            format!("{},trim={value},clip", opts.expected),
        )));
    }
    let at = item.command.from + COMMAND.len();
    Ok(Some(Edit {
        from: at,
        to: at,
        expected: String::new(),
        insert: format!("[trim={value},clip]"),
    }))
}

#[tauri::command]
pub(crate) fn lab_analyze(app: tauri::AppHandle, lab: State<'_, LabRoot>, context: Context) -> Result<Analysis, String> {
    let documents = crate::workspace::read_workspace_settings(app).ok().map(|s| PathBuf::from(s.documents_dir));
    lab.adopt(&context.root, documents.as_deref());
    analyze(&lab, &context, true)
}
/// WORD-HINT-001: whether Word mode may open this project, asked when it is opened, so the mode buttons can say it
/// before a click. Ok does not promise more: the files themselves are checked when Word mode reads them.
#[tauri::command]
pub(crate) fn lab_word_support(app: tauri::AppHandle, lab: State<'_, LabRoot>, root: String) -> Result<(), String> {
    let documents = crate::workspace::read_workspace_settings(app).ok().map(|s| PathBuf::from(s.documents_dir));
    lab.adopt(&root, documents.as_deref());
    word_support(&lab, &approved_root(Path::new(&root))?)
}
fn word_support(lab: &LabRoot, path: &Path) -> Result<(), String> {
    if !lab.allows(path) { return Err(refusal(path)); }
    // The wizard remembers every project it makes, of any template; those of the other templates stay LaTeX only.
    let why = refusal(path);
    if OTHER_TEMPLATES.iter().any(|id| why == format!("WORD_UNSUPPORTED:template:{id}")) { Err(why) } else { Ok(()) }
}
/// The wizard's templates Word mode does not open (WORD-TEMPL-001 is the design for them); WORD-SLIDES-001 opened the presentation.
const OTHER_TEMPLATES: [&str; 1] = ["tul-poster"];
#[tauri::command]
pub(crate) fn lab_crop(
    lab: State<'_, LabRoot>,
    context: Context,
    buffer_revision: String,
    id: usize,
    crop: Crop,
) -> Result<Option<Edit>, String> {
    let analysis = analyze(&lab, &context, false)?;
    if analysis.buffer_revision != buffer_revision {
        return Err("Konflikt revize bufferu.".into());
    }
    patch(
        analysis.images.get(id).ok_or("Výběr již neexistuje.")?,
        &crop,
    )
}

pub(crate) fn is_fixture(root: &Path) -> bool {
    LabRoot::from_args().fixture.as_deref() == Some(root)
}

#[derive(Serialize)]
struct Block {
    kind: &'static str,
    anchor: Span,
    text: String,
    image: Option<usize>,
    edit: Option<Span>,
    level: usize,
}

const ESCAPES: &[&str] = &[
    r"\space{}",
    r"\textbackslash{}",
    r"\textasciicircum{}",
    r"\textasciitilde{}",
    r"\{",
    r"\}",
    r"\#",
    r"\%",
    r"\&",
    r"\$",
    r"\_",
];
/// Text commands the visual editor writes, with a family number: one command per family on the same
/// text (\textit and \emph are both italic, superscript and subscript exclude each other).
const MARKS: &[(&str, u8)] = &[
    (r"\textbf{", 0),
    (r"\textit{", 1),
    (r"\emph{", 1),
    (r"\textsc{", 2),
    (r"\texttt{", 3),
    (r"\underline{", 4),
    (r"\textsuperscript{", 5),
    (r"\textsubscript{", 5),
];
/// Mirrors MAX_MARKS in word-syntax.ts.
const MAX_MARKS: usize = 4;
const NEWLINE: &str = r"\newline";
/// Literal text with TeX escapes, text commands from MARKS nested at most MAX_MARKS deep, and (outside headings)
/// `\newline` line breaks that are neither first nor inside a mark. Mirrors `decodeInline` in word-syntax.ts.
fn inline_ok(text: &str, marks: bool) -> bool {
    inline_ok_with(text, marks, true)
}
fn inline_ok_with(text: &str, marks: bool, breaks: bool) -> bool {
    if text == r"\mbox{}" {
        return true;
    }
    if text.starts_with(NEWLINE) {
        return false;
    }
    inline_run(text, if marks { MAX_MARKS } else { 0 }, &mut Vec::new(), breaks) == Some(text.len())
}
/// Returns the bytes consumed: the whole text at top level, or up to the closing brace inside a mark.
fn inline_run(text: &str, depth: usize, open: &mut Vec<u8>, breaks: bool) -> Option<usize> {
    let mut at = 0;
    while at < text.len() {
        let rest = &text[at..];
        if let Some(token) = ESCAPES.iter().find(|e| rest.starts_with(**e)) {
            at += token.len();
            continue;
        }
        if let Some(after) = rest.strip_prefix(NEWLINE) {
            if !breaks || !open.is_empty() {
                return None;
            }
            if after.is_empty() {
                at += NEWLINE.len();
            } else if after.starts_with(' ') {
                at += NEWLINE.len() + 1;
            } else {
                return None;
            }
            continue;
        }
        // WORD-INSERT-001 atoms: only at the top level of a paragraph or list item (never inside a mark, never in
        // headings, where `breaks` is false). Mirrors the footnote and `$` branches of `decodeInline`.
        if let Some(after) = rest.strip_prefix(FOOTNOTE) {
            if !breaks || !open.is_empty() {
                return None;
            }
            let end = plain_end(after)?;
            let text = &after[..end];
            if !plain_ok(text) || text.trim().is_empty() {
                return None;
            }
            at += FOOTNOTE.len() + end + 1;
            continue;
        }
        // WORD-REF-001: a cross-reference, under the same rule as the other atoms.
        if let Some(used) = ref_len(rest) {
            if !breaks || !open.is_empty() {
                return None;
            }
            at += used;
            continue;
        }
        // WORD-CITE-001: a citation, under the same rule.
        if let Some(used) = cite_len(rest) {
            if !breaks || !open.is_empty() {
                return None;
            }
            at += used;
            continue;
        }
        if let Some(after) = rest.strip_prefix('$') {
            if !breaks || !open.is_empty() {
                return None;
            }
            let end = after.find('$')?;
            if !math_ok(&after[..end]) {
                return None;
            }
            at += end + 2;
            continue;
        }
        if rest.starts_with('}') {
            return (!open.is_empty()).then_some(at);
        }
        if let Some((mark, family)) = MARKS.iter().find(|(m, _)| rest.starts_with(*m)) {
            if depth == 0 || open.contains(family) {
                return None;
            }
            open.push(*family);
            let inner = &rest[mark.len()..];
            let used = inline_run(inner, depth - 1, open, breaks);
            open.pop();
            let used = used?;
            if used == 0 || !inner[used..].starts_with('}') {
                return None;
            }
            at += mark.len() + used + 1;
            continue;
        }
        let c = rest.chars().next()?;
        if c.is_control() || matches!(c, '\\' | '{' | '}' | '#' | '%' | '&' | '$' | '^' | '_' | '~') {
            return None;
        }
        at += c.len_utf8();
    }
    open.is_empty().then_some(at)
}
/// One line of a list in the form the editor writes: environment markers and `\item` lines.
fn list_line(line: &str) -> bool {
    matches!(
        line,
        r"\begin{itemize}" | r"\end{itemize}" | r"\begin{enumerate}" | r"\end{enumerate}" | r"\item"
    ) || line
        .strip_prefix(r"\item ")
        .is_some_and(|rest| !rest.is_empty() && !rest.starts_with(' ') && inline_ok(rest, true))
}
/// Mirrors word-headings.ts: in a thesis the first level is the chapter.
fn heading_in(line: &str, thesis: bool) -> Option<(usize, usize, &str)> {
    let line = label_at(line, "kap").map_or(line, |at| &line[..at]);
    let all = [r"\chapter{", r"\section{", r"\subsection{", r"\subsubsection{"];
    all[usize::from(!thesis)..]
        .iter()
        .enumerate()
        .find_map(|(i, prefix)| {
            let title = line.strip_prefix(prefix)?.strip_suffix('}')?;
            inline_ok_with(title, true, false).then_some((i + 1, prefix.len(), title))
        })
}
#[cfg(test)]
fn heading(line: &str) -> Option<(usize, usize, &str)> {
    heading_in(line, false)
}
/// A paragraph with citations: shown read-only, but it does not protect the rest of the thesis.
fn cited(line: &str) -> bool {
    let mut out = String::new();
    let mut rest = line;
    let mut found = false;
    while let Some(at) = [r"\autocite{", r"\parencite{", r"\cite{"]
        .iter()
        .filter_map(|c| Some((rest.find(c)?, c.len())))
        .min()
    {
        let inner = &rest[at.0 + at.1..];
        let Some(end) = inner.find('}') else { return false };
        let key = &inner[..end];
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b":_-.,".contains(&b)) {
            return false;
        }
        out.push_str(rest[..at.0].strip_suffix('~').unwrap_or(&rest[..at.0]));
        rest = &inner[end + 1..];
        found = true;
    }
    out.push_str(rest);
    found && inline_ok(&out, true)
}
fn protected(line: &str) -> bool {
    matches!(
        line,
        r"\newcommand{\labmetric}{RMSE}"
            | r"\begin{equation} E = mc^2 \end{equation}"
            | r"\begin{tabular}{lr} Vzorek & 42 \end{tabular}"
            | r"\cite{lab-reference}"
            | r"\begin{thebibliography}{1}\bibitem{lab-reference} Testovací zdroj.\end{thebibliography}"
            | r"\labmetric"
    )
}
#[cfg(test)]
fn blocks(source: &str, images: &[Image], trusted: bool) -> Vec<Block> {
    blocks_in(source, images, trusted, false)
}
fn blocks_in(source: &str, images: &[Image], trusted: bool, thesis: bool) -> Vec<Block> {
    let mut at = 0;
    source
        .split_inclusive('\n')
        .filter_map(|line| {
            let start = at;
            at += line.len();
            // A byte order mark belongs to the file, not to the first line of the text.
            let bom = if start == 0 && line.starts_with('\u{feff}') { '\u{feff}'.len_utf8() } else { 0 };
            let start = start + bom;
            let text = line[bom..].trim_end_matches(['\r', '\n']);
            let body = text.trim();
            if body.is_empty() {
                return None;
            }
            let anchor = span(source, start, start + text.len());
            let img = images.iter().find(|img| {
                img.command.from >= anchor.from
                    && img.command.to <= anchor.to
                    && img.reason.is_none()
                    && body.strip_prefix(r"\noindent") == Some(img.command.expected.as_str())
            });
            let body_at = start + (body.as_ptr() as usize - text.as_ptr() as usize);
            let (kind, shown, editable, level) = if img.is_some() {
                ("image", text, None, 0)
            } else if object_line(body).is_some() {
                (
                    "object",
                    body,
                    trusted.then(|| span(source, body_at, body_at + body.len())),
                    0,
                )
            } else if let Some((level, offset, title)) = heading_in(body, thesis) {
                (
                    "heading",
                    title,
                    trusted.then(|| span(source, body_at + offset, body_at + offset + title.len())),
                    level,
                )
            } else if list_line(body) {
                (
                    "list",
                    body,
                    trusted.then(|| span(source, body_at, body_at + body.len())),
                    0,
                )
            } else if inline_ok(body, true) && !protected(body) {
                (
                    "text",
                    body,
                    trusted.then(|| span(source, body_at, body_at + body.len())),
                    0,
                )
            } else {
                ("opaque", text, None, 0)
            };
            Some(Block {
                kind,
                anchor,
                text: shown.to_string(),
                image: img.map(|i| i.id),
                edit: editable,
                level,
            })
        })
        .collect()
}

// ---- WORD-INSERT-001 (karta Vložení): mirrors src/word-objects.ts; keep both in sync. ----

/// Mirrors MAX_ROWS, MAX_COLUMNS, MAX_MATH and MAX_PLAIN in word-objects.ts (lengths in UTF-16 code units).
const MAX_ROWS: usize = 40;
const MAX_COLUMNS: usize = 10;
const MAX_MATH: usize = 500;
const MAX_PLAIN: usize = 1000;
const FOOTNOTE: &str = r"\footnote{";
/// PAIRS in word-objects.ts: the escapes plain text (cells, captions, footnotes) may use; no `\space{}`.
const PLAIN_PAIRS: &[&str] = &[
    r"\textbackslash{}",
    r"\textasciicircum{}",
    r"\textasciitilde{}",
    r"\{",
    r"\}",
    r"\#",
    r"\%",
    r"\&",
    r"\$",
    r"\_",
];
/// DENIED in word-objects.ts: commands never accepted inside maths.
const DENIED: &[&str] = &[
    "input", "include", "write", "immediate", "openout", "openin", "read", "def", "edef", "gdef", "xdef", "let",
    "catcode", "csname", "endcsname", "newcommand", "renewcommand", "providecommand", "begin", "end", "usepackage",
    "documentclass", "makeatletter", "special", "directlua", "verb", "url", "href", "includegraphics", "footnote",
    "newline", "par", "item", "chapter", "section", "subsection", "subsubsection", "label", "ref", "eqref", "cite", "loop",
    "expandafter",
];

/// CONTROL in word-objects.ts.
fn control(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}' | '\u{2028}' | '\u{2029}' | '\u{feff}')
}

/// `decodePlain(source) !== null`: characters plus PLAIN_PAIRS escapes, no commands or braces, at most MAX_PLAIN
/// decoded UTF-16 units. Every escape decodes to one unit, so re-encoding gives the same source.
fn plain_ok(source: &str) -> bool {
    let (mut at, mut units) = (0, 0);
    while at < source.len() {
        let rest = &source[at..];
        if let Some(token) = PLAIN_PAIRS.iter().find(|t| rest.starts_with(**t)) {
            at += token.len();
            units += 1;
            continue;
        }
        let Some(c) = rest.chars().next() else {
            return false;
        };
        if control(c) || r"\{}#%&$^_~".contains(c) {
            return false;
        }
        at += c.len_utf8();
        units += c.len_utf16();
    }
    units <= MAX_PLAIN
}

/// `plainEnd` in word-syntax.ts: the byte offset of the `}` that closes a plain-text argument.
fn plain_end(source: &str) -> Option<usize> {
    let mut at = 0;
    while at < source.len() {
        let rest = &source[at..];
        if let Some(token) = PLAIN_PAIRS.iter().find(|t| rest.starts_with(**t)) {
            at += token.len();
            continue;
        }
        let c = rest.chars().next()?;
        match c {
            '}' => return Some(at),
            '\\' | '{' => return None,
            _ => at += c.len_utf8(),
        }
    }
    None
}

/// `mathOk` in word-objects.ts: commands are `\letters` (not DENIED) or `\` with one of `{}|,;:! `; braces balanced;
/// no `$ % # & ~`, no `^^`, no control characters; 1..=MAX_MATH UTF-16 units and not blank. All tested characters are
/// ASCII, so walking UTF-8 bytes is equivalent to walking UTF-16 units.
fn math_ok(tex: &str) -> bool {
    if tex.trim().is_empty()
        || tex.encode_utf16().count() > MAX_MATH
        || tex.chars().any(control)
        || tex.contains("^^")
    {
        return false;
    }
    let b = tex.as_bytes();
    let (mut at, mut depth) = (0, 0i32);
    while at < b.len() {
        match b[at] {
            b'\\' => {
                let name = b[at + 1..].iter().take_while(|c| c.is_ascii_alphabetic()).count();
                if name > 0 {
                    if DENIED.contains(&&tex[at + 1..at + 1 + name]) {
                        return false;
                    }
                    at += 1 + name;
                    continue;
                }
                match b.get(at + 1) {
                    Some(c) if b"{}|,;:! ".contains(c) => at += 2,
                    _ => return false,
                }
                continue;
            }
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            b'$' | b'%' | b'#' | b'&' | b'~' => return false,
            _ => {}
        }
        at += 1;
    }
    depth == 0
}

/// FILE in word-objects.ts plus its `..` rule: `[A-Za-z0-9_-][A-Za-z0-9._-]{0,80}.(png|jpg|jpeg)`, no `..`.
fn file_name_ok(name: &str) -> bool {
    let Some(stem) = [".png", ".jpg", ".jpeg"].iter().find_map(|ext| name.strip_suffix(ext)) else {
        return false;
    };
    let b = stem.as_bytes();
    !name.contains("..")
        && (1..=81).contains(&b.len())
        && (b[0].is_ascii_alphanumeric() || matches!(b[0], b'_' | b'-'))
        && b[1..].iter().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

// ---- WORD-REF-001 (karta Reference): mirrors src/word-labels.ts; keep both in sync. ----

const REF_WORDS: &[(&str, &str, &str)] = &[
    ("tab", "tabulka~", "Tabulka~"),
    ("obr", "obrázek~", "Obrázek~"),
    ("rov", "rovnice~", "Rovnice~"),
    ("kap", "kapitola~", "Kapitola~"),
];
/// The part of a label after the prefix: `[a-z0-9-]{1,40}`.
fn label_name(name: &str) -> bool {
    (1..=40).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
/// Byte offset of a final `\label{prefix:name}`, or None. Mirrors `splitLabel`.
fn label_at(body: &str, prefix: &str) -> Option<usize> {
    let inner = body.strip_suffix('}')?;
    let at = inner.rfind(r"\label{")?;
    let name = inner[at + r"\label{".len()..].strip_prefix(prefix)?.strip_prefix(':')?;
    label_name(name).then_some(at)
}
/// Length of the reference at the start of `rest`, exactly as `refSource` writes it. Mirrors `refAt`.
fn ref_len(rest: &str) -> Option<usize> {
    let word = REF_WORDS
        .iter()
        .find_map(|(prefix, lower, upper)| [lower, upper].into_iter().find(|w| rest.starts_with(**w)).map(|w| (*prefix, w.len())));
    let at = word.map_or(0, |(_, len)| len);
    let tail = &rest[at..];
    let (open, inner) = tail.strip_prefix('(').map_or((0, tail), |t| (1, t));
    let id = inner.strip_prefix(r"\ref{")?;
    let id = &id[..id.find('}')?];
    let (prefix, name) = id.split_once(':')?;
    if !label_name(name)
        || !REF_WORDS.iter().any(|(p, _, _)| *p == prefix)
        || word.is_some_and(|(p, _)| p != prefix)
        || (open == 1) != (prefix == "rov")
    {
        return None;
    }
    let used = r"\ref{".len() + id.len() + 1;
    if open == 1 && !inner[used..].starts_with(')') {
        return None;
    }
    Some(at + used + 2 * open)
}

// ---- WORD-CITE-001: mirrors src/word-cite.ts; keep both in sync. ----

fn cite_key_ok(key: &str) -> bool {
    (1..=80).contains(&key.len())
        && key.as_bytes()[0].is_ascii_alphanumeric()
        && key.bytes().all(|b| b.is_ascii_alphanumeric() || b":_.+/-".contains(&b))
}
/// Length of the citation at the start of `rest`, exactly as `citeSource` writes it. Mirrors `citeAt`.
fn cite_len(rest: &str) -> Option<usize> {
    let body = rest.strip_prefix('~').unwrap_or(rest);
    let mut inner = [r"\cite", r"\parencite", r"\autocite"].iter().find_map(|c| body.strip_prefix(*c).filter(|r| r.starts_with(['[', '{'])))?;
    if let Some(after) = inner.strip_prefix('[') {
        let end = after.find([']', '['])?;
        let note = &after[..end];
        if !after[end..].starts_with(']') || note.trim().is_empty() || note.encode_utf16().count() > 200
            || note.contains('\u{a0}') || !note.split('~').all(plain_ok)
        {
            return None;
        }
        inner = &after[end + 1..];
    }
    let inner = inner.strip_prefix('{')?;
    let end = inner.find(['}', '{']).filter(|e| *e <= 600 && inner[*e..].starts_with('}'))?;
    let ok = inner[..end].split(',').enumerate().all(|(i, k)| cite_key_ok(if i > 0 { k.strip_prefix(' ').unwrap_or(k) } else { k }));
    ok.then(|| rest.len() - inner.len() + end + 1)
}

/// A .bib file of the paper.
#[derive(Serialize)]
pub(crate) struct Sources {
    rel: String,
    text: String,
    revision: String,
    problem: Option<String>,
}
const BIB_LIMIT: u64 = 1024 * 1024;

/// A .bib file below the project: plain names, real folders and a real file.
fn read_bib(root: &Path, rel: &str) -> Result<(String, String), String> {
    let name_ok = |p: &str| !p.is_empty() && !p.starts_with('.') && !p.ends_with(['.', ' ']) && !p.chars().any(|c| c.is_control() || r#"\:*?"<>|"#.contains(c));
    if !rel.ends_with(".bib") || rel.len() > 200 || !rel.split('/').all(name_ok) {
        return Err("Neplatná cesta k souboru se zdroji.".into());
    }
    let data = read_below(root, rel, BIB_LIMIT).map_err(|e| {
        if e.contains("limit") { "Soubor se zdroji je větší než 1 MB.".to_string() } else { "Soubor se zdroji nejde přečíst.".to_string() }
    })?;
    let revision = crate::documents::revision(&data);
    let text = String::from_utf8(data).map_err(|_| "Soubor se zdroji není v UTF-8.")?;
    Ok((text, revision))
}
fn read_sources(lab: &LabRoot, root: &str, files: &[String]) -> Result<Vec<Sources>, String> {
    let root = approved_lab_root(lab, root)?;
    Ok(files.iter().take(20).map(|rel| match read_bib(&root, rel) {
        Ok((text, revision)) => Sources { rel: rel.clone(), text, revision, problem: None },
        Err(problem) => Sources { rel: rel.clone(), text: String::new(), revision: String::new(), problem: Some(problem) },
    }).collect())
}
fn save_sources(lab: &LabRoot, root: &str, rel: &str, content: String, expected: String) -> Result<String, String> {
    let root = approved_lab_root(lab, root)?;
    // The same checks as for reading, so nothing but an existing .bib file of the project is ever written.
    read_bib(&root, rel)?;
    if content.len() as u64 > BIB_LIMIT || content.contains('\0') {
        return Err("Soubor se zdroji je příliš velký.".into());
    }
    crate::documents::save_document(root.to_string_lossy().into_owned(), rel.into(), content, expected)
}
/// WORD-FILES-002: a reference to a heading, table, figure or equation in another file of the paper gives that place a
/// label. Only that one line changes: `line` has to be in the file exactly once, `labelled` is the same line with one
/// \label{prefix:name} more, and the file must not have changed since it was read (save_document checks the revision).
fn label_other(lab: &LabRoot, root: &str, rel: &str, index: usize, line: &str, labelled: &str) -> Result<String, String> {
    let root = approved_root(Path::new(root))?;
    if !lab.allows(&root) { return Err("Projekt není otevřený v Hybrid Labu.".into()); }
    if rel.contains('\\') || rel.contains(':') || !rel.ends_with(".tex") || rel.split('/').any(|p| matches!(p, "" | "." | "..")) {
        return Err("Neplatný soubor.".into());
    }
    let data = read_below(&root, rel, 128 * 1024)?;
    let text = paper_text(&data)?;
    let found = labelled.match_indices(r"\label{").filter_map(|(at, _)| {
        let end = at + labelled[at..].find('}')?;
        let id = &labelled[at + 7..end];
        let ok = id.split_once(':').is_some_and(|(p, n)| matches!(p, "kap" | "tab" | "obr" | "rov") && !n.is_empty()
            && n.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'));
        (ok && format!("{}{}", &labelled[..at], &labelled[end + 1..]) == line).then_some(id)
    }).collect::<Vec<_>>();
    let [id] = found[..] else { return Err("Značku se nepodařilo připravit.".into()) };
    if line.trim() != line || line.is_empty() || line.contains('\n') || labelled.contains('\n') { return Err("Neplatný řádek.".into()); }
    if text.contains(&format!(r"\label{{{id}}}")) { return Err("Tato značka už v souboru je.".into()); }
    // The line the page showed, checked as it is on the disk now; a BOM is not part of the first line.
    let bare = |i: usize, l: &str| if i == 0 { l.strip_prefix('\u{feff}').unwrap_or(l) } else { l }.to_string();
    if text.split('\n').nth(index).map(|l| bare(index, l).trim().to_string()).as_deref() != Some(line) {
        return Err("Cíl odkazu se v souboru změnil. Klikněte do jeho kapitoly a zkuste to znovu.".into());
    }
    let out: Vec<String> = text.split('\n').enumerate().map(|(i, l)| {
        if i != index { return l.to_string(); }
        let bom = if l.len() != bare(i, l).len() { "\u{feff}" } else { "" };
        let l = bare(i, l);
        let start = l.len() - l.trim_start().len();
        let end = l.trim_end().len();
        format!("{bom}{}{}{}", &l[..start], labelled, &l[end..])
    }).collect();
    crate::documents::save_document(root.to_string_lossy().into_owned(), rel.into(), out.join("\n"), crate::documents::revision(&data))
}
#[tauri::command]
pub(crate) fn lab_label(lab: State<'_, LabRoot>, root: String, rel: String, index: usize, line: String, labelled: String) -> Result<String, String> {
    label_other(&lab, &root, &rel, index, &line, &labelled)
}
#[tauri::command]
pub(crate) fn lab_sources(lab: State<'_, LabRoot>, root: String, files: Vec<String>) -> Result<Vec<Sources>, String> {
    read_sources(&lab, &root, &files)
}
#[tauri::command]
pub(crate) fn lab_sources_save(lab: State<'_, LabRoot>, root: String, rel: String, content: String, revision: String) -> Result<String, String> {
    save_sources(&lab, &root, &rel, content, revision)
}

/// The numbers of the sources from the .bbl biber wrote: biblatex counts the entries of its one list in their order.
/// None when the numbers may differ (more lists, entries with options, labels of their own).
fn bbl_numbers(text: &str) -> Option<Vec<(String, String)>> {
    let lists = text.lines().filter(|l| l.trim_start().starts_with(r"\datalist[")).count();
    if lists != 1 || text.contains(r"\field{shorthand}") || text.contains(r"\field{labelprefix}") || text.contains(r"\set{") {
        return None;
    }
    let mut out = Vec::new();
    for line in text.lines().map(str::trim) {
        let Some(rest) = line.strip_prefix(r"\entry").filter(|r| r.starts_with('{')) else { continue };
        let (key, rest) = group(rest)?;
        // After the type come the options of the entry; with any of them it may be left out of the list.
        let (_, options) = group(rest)?;
        if !options.replace("{}", "").trim().is_empty() {
            return None;
        }
        out.push((key.to_string(), (out.len() + 1).to_string()));
    }
    Some(out)
}
/// `\bibcite{key}{1}`, written by BibTeX styles that number the sources.
fn aux_cite(line: &str) -> Option<(String, String)> {
    let (key, rest) = group(line.strip_prefix(r"\bibcite")?)?;
    let (number, _) = group(rest)?;
    (cite_key_ok(key) && number_ok(number)).then(|| (key.to_string(), number.to_string()))
}

fn placement(rest: &str) -> Option<&str> {
    rest.strip_prefix("[htbp]").or_else(|| rest.strip_prefix("[h!]"))
}

/// `decodeObject(line) !== null` in word-objects.ts: the canonical one-line table, figure or equation the Insert tab
/// writes (decode followed by re-encode reproduces the line), or None.
fn object_line(line: &str) -> Option<&'static str> {
    for (prefix, tail) in [("tab", r"\end{table}"), ("obr", r"\end{figure}"), ("rov", r"\end{equation}")] {
        let Some(body) = line.strip_suffix(tail) else {
            continue;
        };
        if let Some(at) = label_at(body, prefix) {
            return bare_object(&format!("{}{tail}", &body[..at]));
        }
    }
    bare_object(line)
}
fn bare_object(line: &str) -> Option<&'static str> {
    if let Some(tex) = line
        .strip_prefix(r"\begin{equation}")
        .and_then(|r| r.strip_suffix(r"\end{equation}"))
        .or_else(|| line.strip_prefix(r"\[").and_then(|r| r.strip_suffix(r"\]")))
    {
        return math_ok(tex).then_some("equation");
    }
    if let Some(rest) = line.strip_prefix(r"\begin{figure}") {
        let rest = placement(rest)?.strip_prefix(r"\centering\includegraphics[width=")?;
        let rest = ["0.5", "0.75", "1"]
            .iter()
            .find_map(|w| rest.strip_prefix(w)?.strip_prefix(r"\textwidth]{obrazky/"))?;
        let (file, rest) = rest.split_once('}')?;
        let caption = rest.strip_prefix(r"\caption{")?.strip_suffix(r"}\end{figure}")?;
        return (file_name_ok(file) && plain_ok(caption)).then_some("figure");
    }
    let rest = line.strip_prefix(r"\begin{table}")?;
    let rest = placement(rest)?.strip_prefix(r"\centering\begin{tabular}{")?;
    let (spec, rest) = rest.split_once('}')?;
    let inner = rest.strip_prefix(r"\hline")?.strip_suffix(r"}\end{table}")?;
    // Greedy `(.*)` for the body: the last `\end{tabular}\caption{` splits body and caption.
    let (body, caption) = inner.rsplit_once(r"\end{tabular}\caption{")?;
    let columns = spec.len().checked_sub(1)? / 2;
    let spec_ok = spec.len() == 2 * columns + 1
        && spec.bytes().enumerate().all(|(i, b)| if i % 2 == 0 { b == b'|' } else { matches!(b, b'l' | b'c' | b'r') });
    if !(1..=MAX_COLUMNS).contains(&columns) || !spec_ok || !plain_ok(caption) {
        return None;
    }
    let mut parts: Vec<&str> = body.split(r" \\ \hline").collect();
    if parts.pop() != Some("") || !(1..=MAX_ROWS).contains(&parts.len()) {
        return None;
    }
    // WORD-TABLE-001: any whole cell may be bold (a row 0 that is all bold is the header).
    // WORD-TABLE-002: cells of a row may be merged, \multicolumn{n}{|c|}{…}, with the left line only in the first column.
    for part in &parts {
        let mut column = 0;
        for cell in part.strip_prefix(' ')?.split(" & ") {
            let (n, cell) = match cell.strip_prefix(r"\multicolumn{") {
                Some(rest) => {
                    let (n, rest) = rest.split_once("}{")?;
                    let n: usize = n.parse().ok().filter(|v: &usize| (1..=MAX_COLUMNS).contains(v) && v.to_string() == n)?;
                    let rest = if column == 0 { rest.strip_prefix('|')? } else { rest };
                    let rest = rest.strip_prefix(['l', 'c', 'r'])?.strip_prefix("|}{")?.strip_suffix('}')?;
                    (n, rest)
                }
                None => (1, cell),
            };
            let bold = cell
                .strip_prefix(r"\textbf{")
                .and_then(|x| x.strip_suffix('}'))
                .filter(|x| !x.is_empty());
            if !plain_ok(bold.unwrap_or(cell)) {
                return None;
            }
            column += n;
        }
        if column != columns {
            return None;
        }
    }
    Some("table")
}

/// Mirrors the 8 MiB image limit of the Insert tab.
const ASSET_LIMIT: u64 = 8 * 1024 * 1024;
const ASSET_DIR: &str = "obrazky";

fn approved_lab_root(lab: &LabRoot, root: &str) -> Result<PathBuf, String> {
    let root = approved_root(Path::new(root))?;
    if !lab.allows(&root) {
        return Err("Obrázky lze číst a vkládat jen ve schválené testovací kopii.".into());
    }
    Ok(root)
}

/// PNG or JPEG signature matching the (lower-case) extension.
fn image_magic_ok(ext: &str, data: &[u8]) -> bool {
    match ext {
        "png" => data.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        "jpg" | "jpeg" => data.starts_with(&[0xFF, 0xD8, 0xFF]),
        _ => false,
    }
}

/// `<root>/obrazky` as a real directory (no link or junction) whose canonical path is exactly that.
fn asset_dir(root: &Path, create: bool) -> Result<PathBuf, String> {
    let dir = root.join(ASSET_DIR);
    if create {
        match fs::symlink_metadata(&dir) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&dir).map_err(|e| e.to_string())?
            }
            Err(e) => return Err(e.to_string()),
            Ok(_) => {}
        }
    }
    direct(&dir, true)?;
    if dir.canonicalize().map_err(|e| e.to_string())? != dir {
        return Err("Složka obrázků je mimo testovací projekt.".into());
    }
    Ok(dir)
}

fn read_asset(lab: &LabRoot, root: &str, rel: &str) -> Result<Vec<u8>, String> {
    let root = approved_lab_root(lab, root)?;
    let name = rel
        .strip_prefix("obrazky/")
        .filter(|n| file_name_ok(n))
        .ok_or("Neplatná cesta k obrázku.")?;
    let dir = asset_dir(&root, false)?;
    let data = read_fixed(&dir, name, ASSET_LIMIT)?;
    let ext = name.rsplit('.').next().unwrap_or("");
    if !image_magic_ok(ext, &data) {
        return Err("Soubor není platný obrázek PNG nebo JPEG.".into());
    }
    Ok(data)
}

/// The stem rule for imported images: `[A-Za-z0-9_-]`, Czech (and a few nearby) letters folded to ASCII, anything
/// else `-`, runs of `-` collapsed and trimmed, at most 60 characters, `obrazek` when nothing is left. Windows device
/// names get a suffix so that `nul.png` never reaches a device.
fn sanitize_stem(stem: &str) -> String {
    let mut out = String::new();
    for c in stem.chars() {
        let folded = match c {
            'á' | 'à' | 'â' | 'ä' => 'a',
            'Á' | 'À' | 'Â' | 'Ä' => 'A',
            'č' | 'ç' => 'c',
            'Č' | 'Ç' => 'C',
            'ď' => 'd',
            'Ď' => 'D',
            'é' | 'ě' | 'è' | 'ê' | 'ë' => 'e',
            'É' | 'Ě' | 'È' | 'Ê' | 'Ë' => 'E',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'Í' | 'Ì' | 'Î' | 'Ï' => 'I',
            'ľ' | 'ĺ' | 'ł' => 'l',
            'Ľ' | 'Ĺ' | 'Ł' => 'L',
            'ň' | 'ñ' => 'n',
            'Ň' | 'Ñ' => 'N',
            'ó' | 'ò' | 'ô' | 'ö' => 'o',
            'Ó' | 'Ò' | 'Ô' | 'Ö' => 'O',
            'ř' | 'ŕ' => 'r',
            'Ř' | 'Ŕ' => 'R',
            'š' => 's',
            'Š' => 'S',
            'ť' => 't',
            'Ť' => 'T',
            'ú' | 'ů' | 'ù' | 'û' | 'ü' => 'u',
            'Ú' | 'Ů' | 'Ù' | 'Û' | 'Ü' => 'U',
            'ý' | 'ÿ' => 'y',
            'Ý' => 'Y',
            'ž' => 'z',
            'Ž' => 'Z',
            c if c.is_ascii_alphanumeric() || c == '_' => c,
            _ => '-',
        };
        if !(folded == '-' && (out.is_empty() || out.ends_with('-'))) {
            out.push(folded);
        }
    }
    out.truncate(60);
    let mut out = out.trim_matches('-').to_string();
    if out.is_empty() {
        out = "obrazek".into();
    }
    let lower = out.to_ascii_lowercase();
    let device = matches!(lower.as_str(), "con" | "prn" | "aux" | "nul")
        || ((lower.starts_with("com") || lower.starts_with("lpt"))
            && lower.len() == 4
            && lower.as_bytes()[3].is_ascii_digit());
    if device {
        out.push_str("-obrazek");
    }
    out
}

/// Copies an image into `dir` under a new name; never overwrites (create_new) and touches nothing else.
fn copy_image(dir: &Path, source: &Path) -> Result<String, String> {
    use std::io::{Read, Write};
    if !source.is_absolute() {
        return Err("Cesta k obrázku musí být absolutní.".into());
    }
    direct(source, false)?;
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg"))
        .ok_or("Vložit lze jen obrázky PNG nebo JPEG.")?;
    let mut data = Vec::new();
    fs::File::open(source)
        .map_err(|e| e.to_string())?
        .take(ASSET_LIMIT + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > ASSET_LIMIT {
        return Err("Obrázek je větší než 8 MiB.".into());
    }
    if !image_magic_ok(&ext, &data) {
        return Err("Soubor není platný obrázek PNG nebo JPEG.".into());
    }
    let stem = sanitize_stem(&source.file_stem().map(|s| s.to_string_lossy()).unwrap_or_default());
    for n in 1..=9999u32 {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        if !file_name_ok(&name) {
            return Err("Neplatný název souboru obrázku.".into());
        }
        let path = dir.join(&name);
        let mut file = match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        };
        if let Err(e) = file.write_all(&data).and_then(|_| file.sync_all()) {
            drop(file);
            // Only the file created just now by create_new is removed.
            let _ = fs::remove_file(&path);
            return Err(e.to_string());
        }
        return Ok(format!("{ASSET_DIR}/{name}"));
    }
    Err("Nepodařilo se najít volný název obrázku.".into())
}

fn import_image(lab: &LabRoot, root: &str, source: &str) -> Result<String, String> {
    let root = approved_lab_root(lab, root)?;
    let dir = asset_dir(&root, true)?;
    copy_image(&dir, Path::new(source))
}

#[tauri::command]
pub(crate) fn lab_asset(lab: State<'_, LabRoot>, root: String, rel: String) -> Result<Vec<u8>, String> {
    read_asset(&lab, &root, &rel)
}
#[tauri::command]
pub(crate) fn lab_import_image(lab: State<'_, LabRoot>, root: String, source: String) -> Result<String, String> {
    import_image(&lab, &root, &source)
}

// ---- WORD-UNLOCK-001: the picture of a figure the author wrote, for its preview on the page. Read only. ----

#[derive(Serialize)]
pub(crate) struct ProjectImage {
    /// The candidate that was found; `data` is empty for PDF and EPS (the page shows only their name).
    rel: String,
    data: Vec<u8>,
}
const PICTURE_EXTS: &[&str] = &["png", "jpg", "jpeg", "pdf", "eps"];
const PICTURE_CANDIDATES: usize = 24;

/// One part of a path as LaTeX writes it in a project: no empty, `.` or `..` part, nothing Windows reads specially.
fn picture_part_ok(part: &str) -> bool {
    !part.is_empty()
        && part != "."
        && part != ".."
        && part.len() <= 120
        && !part.ends_with(['.', ' '])
        && !part.chars().any(|c| c.is_control() || matches!(c, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
}

/// The first of `candidates` (paths relative to the project, as TeX would try them) that is a picture in the project.
fn read_project_image(lab: &LabRoot, root: &str, candidates: &[String]) -> Result<ProjectImage, String> {
    let root = approved_lab_root(lab, root)?;
    if candidates.len() > PICTURE_CANDIDATES {
        return Err("Příliš mnoho možných cest k obrázku.".into());
    }
    for rel in candidates {
        let parts: Vec<&str> = rel.split('/').collect();
        if rel.len() > 300 || parts.len() > 8 || !parts.iter().all(|p| picture_part_ok(p)) {
            continue;
        }
        let Some((name, dirs)) = parts.split_last() else { continue };
        let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
        if !PICTURE_EXTS.contains(&ext.as_str()) {
            continue;
        }
        // Every folder on the way is a real folder (no link or junction) and stays inside the project.
        let mut dir = root.clone();
        if !dirs.iter().all(|d| {
            dir.push(d);
            direct(&dir, true).is_ok()
        }) {
            continue;
        }
        let Ok(folder) = dir.canonicalize() else { continue };
        if !folder.starts_with(&root) || direct(&folder.join(name), false).is_err() {
            continue;
        }
        if ext == "pdf" || ext == "eps" {
            return Ok(ProjectImage { rel: rel.clone(), data: Vec::new() });
        }
        let data = read_fixed(&folder, name, ASSET_LIMIT)?;
        // A file whose content is not its extension is not shown; the next candidate may be (review WORD-UNLOCK-001).
        if !image_magic_ok(&ext, &data) {
            continue;
        }
        return Ok(ProjectImage { rel: rel.clone(), data });
    }
    Err("Obrázek se v projektu nenašel.".into())
}

#[tauri::command]
pub(crate) fn lab_project_image(lab: State<'_, LabRoot>, root: String, candidates: Vec<String>) -> Result<ProjectImage, String> {
    read_project_image(&lab, &root, &candidates)
}

// ---- WORD-NUM-001: the numbers the template gave to tables, figures, equations and headings. Read only. ----

const AUX_LIMIT: u64 = 4 * 1024 * 1024;
const AUX_FILES: usize = 60;
const TEX_FILES: usize = 300;
const PREFIXES: &[&str] = &["tab", "obr", "rov", "kap"];

#[derive(Serialize, Default)]
pub(crate) struct Numbers {
    /// False when there is no finished compile to read from.
    known: bool,
    labels: Vec<(String, String)>,
    /// Entries of the lists LaTeX writes: (table, figure, chapter, section…; LaTeX text; number).
    captions: Vec<(String, String, String)>,
    /// Labels written in other .tex files of the project.
    elsewhere: Vec<String>,
    /// WORD-CITE-001: (key of a source; its number in the list of sources).
    cites: Vec<(String, String)>,
    /// WORD-WYSIWYG-001: (label; its page; the name hyperref gives the place, as section.1.3, or nothing).
    places: Vec<(String, String, String)>,
}

fn label_id_ok(id: &str) -> bool {
    id.split_once(':').is_some_and(|(p, name)| PREFIXES.contains(&p) && label_name(name))
}
fn number_ok(n: &str) -> bool {
    (1..=20).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.')
}
/// `{…}` at the start of `s`: its inside and the rest.
fn group(s: &str) -> Option<(&str, &str)> {
    let inner = s.trim_start().strip_prefix('{')?;
    let mut depth = 1;
    let mut escaped = false;
    for (at, c) in inner.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some((&inner[..at], &inner[at + 1..]));
                }
            }
            _ => {}
        }
    }
    None
}
/// A label of an imported paper: any plain name, not only the ones the Reference tab writes.
fn any_label_ok(id: &str) -> bool {
    (1..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b":_-.".contains(&b))
}
fn aux_label(line: &str, any: bool) -> Option<(String, String)> {
    let (id, rest) = group(line.strip_prefix(r"\newlabel")?)?;
    let (number, _) = group(group(rest)?.0)?;
    ((label_id_ok(id) || (any && any_label_ok(id))) && number_ok(number)).then(|| (id.to_string(), number.to_string()))
}
fn aux_place(line: &str) -> Option<(String, String, String)> {
    let (id, rest) = group(line.strip_prefix(r"\newlabel")?)?;
    let (_, rest) = group(group(rest)?.0)?;
    let (page, rest) = group(rest)?;
    let anchor = group(rest).and_then(|(_, rest)| group(rest)).map_or("", |(a, _)| a);
    let anchor = if anchor.len() <= 80 && anchor.bytes().all(|b| b.is_ascii_alphanumeric() || b"._*-".contains(&b)) { anchor } else { "" };
    (any_label_ok(id) && number_ok(page)).then(|| (id.to_string(), page.to_string(), anchor.to_string()))
}
fn aux_caption(line: &str) -> Option<(String, String, String)> {
    let (_, rest) = group(line.strip_prefix(r"\@writefile")?)?;
    let entry = group(rest)?.0;
    let (kind, rest) = group(entry.strip_prefix(r"\contentsline")?)?;
    let (number, text) = group(group(rest)?.0.strip_prefix(r"\numberline")?)?;
    let float = matches!(kind, "table" | "figure");
    if !number_ok(number) || text.len() > 4000 || !(float || matches!(kind, "chapter" | "section" | "subsection")) {
        return None;
    }
    let text = if float { group(text)?.0 } else { text };
    Some((kind.to_string(), text.to_string(), number.to_string()))
}
/// `\@input{dir/name.aux}`, written for every \include.
fn aux_input(line: &str) -> Option<&str> {
    let name = group(line.strip_prefix(r"\@input")?)?.0;
    let ok = name.ends_with(".aux")
        && name.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b)));
    ok.then_some(name)
}
/// A file below `base`; every folder on the way is a real folder.
fn read_below(base: &Path, rel: &str, limit: u64) -> Result<Vec<u8>, String> {
    let mut dir = base.to_path_buf();
    let (folders, name) = rel.rsplit_once('/').unwrap_or(("", rel));
    for part in folders.split('/').filter(|p| !p.is_empty()) {
        dir.push(part);
        direct(&dir, true)?;
    }
    read_fixed(&dir, name, limit)
}
#[cfg(test)]
fn read_numbers(root: &Path) -> Numbers {
    read_numbers_of(root, None, None)
}
/// `paper`: the main file of an imported paper; None is the thesis with its text in chapter.tex.
/// `own`: the file in the editor, when it is not the main file.
fn read_numbers_of(root: &Path, paper: Option<&str>, own: Option<&str>) -> Numbers {
    let stem = paper.and_then(|p| p.strip_suffix(".tex")).unwrap_or("main");
    let aux = format!("{stem}.aux");
    let mut out = Numbers { elsewhere: labels_elsewhere(root, own.or(paper).unwrap_or(CHAPTER)), ..Numbers::default() };
    let build = root.join("build");
    let written = |name: &str| {
        direct(&build.join(name), false).ok()?;
        fs::metadata(build.join(name)).ok()?.modified().ok()
    };
    // A compile that failed leaves main.aux newer than the last good PDF, and often incomplete.
    if direct(&build, true).is_err() || !matches!((written(&aux), written(&format!("{stem}.pdf"))), (Some(aux), Some(pdf)) if aux <= pdf) {
        return out;
    }
    let mut files = vec![aux];
    let mut next = 0;
    while next < files.len() {
        let data = read_below(&build, &files[next], AUX_LIMIT);
        next += 1;
        let Ok(data) = data else { continue };
        for line in String::from_utf8_lossy(&data).lines() {
            if let Some(found) = aux_cite(line) {
                out.cites.push(found);
            } else if let Some(found) = aux_label(line, paper.is_some()) {
                out.places.extend(aux_place(line));
                out.labels.push(found);
            } else if let Some(found) = aux_caption(line) {
                out.captions.push(found);
            } else if let Some(name) = aux_input(line).filter(|n| files.len() < AUX_FILES && !files.iter().any(|f| f == n)) {
                files.push(name.to_string());
            }
        }
    }
    let bbl = format!("{stem}.bbl");
    if out.cites.is_empty() && matches!((written(&bbl), written(&format!("{stem}.pdf"))), (Some(bbl), Some(pdf)) if bbl <= pdf) {
        if let Ok(data) = read_below(&build, &bbl, AUX_LIMIT) {
            out.cites = bbl_numbers(&String::from_utf8_lossy(&data)).unwrap_or_default();
        }
    }
    out.known = true;
    out
}
fn labels_in(text: &str) -> Vec<String> {
    text.lines()
        .filter(|l| !l.trim_start().starts_with('%'))
        .flat_map(|l| l.split(r"\label{").skip(1))
        .filter_map(|rest| Some(rest[..rest.find('}')?].to_string()))
        .filter(|id| label_id_ok(id))
        .collect()
}
fn labels_elsewhere(root: &Path, own: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut seen = 0;
    let mut dirs = vec![(root.to_path_buf(), 0, String::new())];
    while let Some((dir, depth, above)) = dirs.pop() {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let rel = format!("{above}{name}");
            if name.starts_with('.') || rel == "build" || rel == own {
                continue;
            }
            if direct(&path, true).is_ok() {
                if depth < 3 {
                    dirs.push((path, depth + 1, rel + "/"));
                }
            } else if name.ends_with(".tex") && seen < TEX_FILES {
                seen += 1;
                if let Ok(data) = read_fixed(&dir, &name, 1024 * 1024) {
                    found.extend(labels_in(&String::from_utf8_lossy(&data)));
                }
            }
        }
    }
    found.sort();
    found.dedup();
    found
}
#[tauri::command]
pub(crate) async fn lab_numbers(lab: State<'_, LabRoot>, root: String, rel: Option<String>, own: Option<String>) -> Result<Numbers, String> {
    let root = approved_lab_root(&lab, &root)?;
    let paper = rel.filter(|r| r != CHAPTER && paper_main(&root, r));
    Ok(read_numbers_of(&root, paper.as_deref(), own.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_formatting_accepts_the_editor_subset_only() {
        for ok in [
            r"Text \textbf{tučně} a \textit{kurzíva}",
            r"\textbf{\textit{obojí}} \textit{\textbf{obráceně}} \emph{a \textbf{b}}",
            r"\textbf{a\textit{b}}c",
            r"První\newline druhý řádek\newline",
            r"50 \% \& \_ \# \textasciitilde{}",
        ] {
            assert!(inline_ok(ok, true), "{ok}");
        }
        for bad in [
            r"\textbf{\textbf{x}}",
            r"\textit{\emph{x}}",
            r"\textbf{\textit{\textbf{x}}}",
            r"\textbf{}",
            r"\newline začátek",
            r"a\newlinex",
            r"\textbf{a\newline b}",
            r"\\",
            r"\ref{x}",
            r"50 %",
        ] {
            assert!(!inline_ok(bad, true), "{bad}");
        }
        assert!(!inline_ok_with(r"Nadpis\newline druhý", true, false));
        assert!(heading(r"\section{\textbf{\textit{Úvod}}}").is_some());
        assert!(heading(r"\section{A\newline B}").is_none());
    }

    #[test]
    fn home_tab_formats_are_editable_text_but_repeats_and_depth_are_not() {
        for ok in [
            r"m\textsuperscript{2} a CO\textsubscript{2}",
            r"\underline{pod} \textsc{Kap} \texttt{kód}",
            r"\textbf{\textit{\textsc{\underline{a}}}}",
            r"\item \texttt{50 \% \& \_}",
        ] {
            assert!(inline_ok(ok, true) || list_line(ok), "{ok}");
        }
        for bad in [
            r"\textsuperscript{\textsubscript{x}}",
            r"\textsc{\textsc{x}}",
            r"\textbf{\textit{\textsc{\texttt{\underline{x}}}}}",
            r"\underline{}",
            r"\underline{a\newline b}",
            r"\textcolor{red}{x}",
        ] {
            assert!(!inline_ok(bad, true), "{bad}");
        }
        assert!(heading(r"\section{CO\textsubscript{2}}").is_some());
    }

    #[test]
    fn list_lines_are_recognised_but_other_environments_are_not() {
        for ok in [r"\begin{itemize}", r"\end{enumerate}", r"\item", r"\item Položka \textbf{tučně}\newline dál"] {
            assert!(list_line(ok), "{ok}");
        }
        for bad in [r"\begin{description}", r"\item[x] y", r"\item  dvojitá", r"\itemx", r"\item 50 %"] {
            assert!(!list_line(bad), "{bad}");
        }
        let source = "Text.\n\n\\begin{itemize}\n    \\item A\n\\end{itemize}\n";
        let kinds: Vec<_> = blocks(source, &[], true).into_iter().map(|b| b.kind).collect();
        assert_eq!(kinds, ["text", "list", "list", "list"]);
    }

    const TABLE_HEAD: &str = r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \textbf{A} & \textbf{B} \\ \hline 1 & 2 \\ \hline\end{tabular}\caption{Popisek}\end{table}";
    const TABLE_PLAIN: &str = r"\begin{table}[h!]\centering\begin{tabular}{|l|l|l|}\hline a & 50 \% &  \\ \hline x \& y & \textbackslash{} & č \\ \hline\end{tabular}\caption{Měření \#1}\end{table}";
    const FIGURE: &str = r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/kalibrace.png}\caption{Popisek}\end{figure}";

    #[test]
    fn insert_tab_objects_are_recognised_only_in_canonical_form() {
        for (ok, kind) in [
            (TABLE_HEAD, "table"),
            (TABLE_PLAIN, "table"),
            (r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline  \\ \hline\end{tabular}\caption{}\end{table}", "table"),
            (r"\begin{table}[htbp]\centering\begin{tabular}{|c|r|l|}\hline 1 & 2 & 3 \\ \hline\end{tabular}\caption{P}\end{table}", "table"),
            (r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \textbf{A} & B \\ \hline A & \textbf{B} \\ \hline\end{tabular}\caption{P}\end{table}", "table"),
            (r"\begin{table}[htbp]\centering\begin{tabular}{|r|}\hline \textbf{A} \\ \hline \textbf{B \&} \\ \hline\end{tabular}\caption{P}\end{table}", "table"),
            // WORD-TABLE-002: merged cells and a cell aligned on its own.
            (r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|l|}\hline \multicolumn{2}{|c|}{A} & B \\ \hline 1 & 2 & 3 \\ \hline\end{tabular}\caption{P}\end{table}", "table"),
            (r"\begin{table}[htbp]\centering\begin{tabular}{|l|c|}\hline x & \multicolumn{1}{r|}{y} \\ \hline\end{tabular}\caption{P}\end{table}", "table"),
            (r"\begin{table}[htbp]\centering\begin{tabular}{|c|c|}\hline \multicolumn{2}{|c|}{\textbf{Hlava}} \\ \hline 1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}", "table"),
            (FIGURE, "figure"),
            (r"\begin{figure}[h!]\centering\includegraphics[width=1\textwidth]{obrazky/A_b-c.d.jpeg}\caption{a \} b}\end{figure}", "figure"),
            (r"\begin{figure}[htbp]\centering\includegraphics[width=0.5\textwidth]{obrazky/x.jpg}\caption{}\end{figure}", "figure"),
            (r"\begin{equation}E = mc^2\end{equation}", "equation"),
            (r"\begin{equation} E = mc^2 \end{equation}", "equation"),
            (r"\[\frac{a}{b} + \alpha_{1}^{2} \{x\} \, \]", "equation"),
        ] {
            assert_eq!(object_line(ok), Some(kind), "{ok}");
        }
        for bad in [
            // wrong column spec, missing/extra spaces, unescaped &, mixed header, empty header cell
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|l|}\hline 1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|c|p|}\hline 1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|cc|}\hline 1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|c|c}\hline 1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline x\textbf{A} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline \textbf{A}x \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline \textbf{\textbf{A}} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline a \\ \hline \textbf{} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{2}{c|}{A} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline x & \multicolumn{1}{|c|}{y} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{3}{|c|}{A} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{2}{|c|}{A} & B \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{0}{|c|}{A} & B & C \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{02}{|c|}{A} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{2}{|c|}{\input{x}} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{2}{|p|}{A} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline \multicolumn{2}{|c|}{A}} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{ll}\hline 1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline 1 & 2\\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline 1 &2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline 1 &  2 \\ \hline \end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline1 & 2 \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline 1 & 2 \\ \hline\end{tabular} \caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline a & b \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline a&b & c \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline \textbf{} \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[t]\centering\begin{tabular}{|l|}\hline a \\ \hline\end{tabular}\caption{P}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline a \\ \hline\end{tabular}\caption{50 %}\end{table}",
            r"\begin{table}[htbp]\centering\begin{tabular}{|l|}\hline \ref{x} \\ \hline\end{tabular}\caption{P}\end{table}",
            // figure: traversal, bad width/extension/name, caption commands
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/a..png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/../x.png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.8\textwidth]{obrazky/x.png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\linewidth]{obrazky/x.png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/x.PNG}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/x.gif}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/.x.png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/a b.png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{x.png}\caption{P}\end{figure}",
            r"\begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/x.png}\caption{\label{f}}\end{figure}",
            r"\begin{figure}[htbp] \centering\includegraphics[width=0.75\textwidth]{obrazky/x.png}\caption{P}\end{figure}",
            // equations: denied commands, $, %, #, &, ~, unbalanced braces, trailing backslash, ^^, blank, \\
            r"\begin{equation}\input{x}\end{equation}",
            r"\[\write18{x}\]",
            r"\begin{equation}a $ b\end{equation}",
            r"\begin{equation}a % b\end{equation}",
            r"\begin{equation}a & b\end{equation}",
            r"\begin{equation}a ~ b\end{equation}",
            r"\begin{equation}\frac{a}{b\end{equation}",
            r"\begin{equation}a}{\end{equation}",
            r"\begin{equation}a\\b\end{equation}",
            r"\begin{equation}a\\\end{equation}",
            r"\[a^^5b\]",
            r"\[   \]",
            r"\[\]",
            r"\begin{equation}\begin{aligned}a\end{aligned}\end{equation}",
            r"\begin{equation}E=mc^2\end{equation} ",
        ] {
            assert_eq!(object_line(bad), None, "{bad}");
        }
        let long = format!(r"\[{}\]", "x".repeat(MAX_MATH + 1));
        assert_eq!(object_line(&long), None);
        assert_eq!(object_line(&format!(r"\[{}\]", "x".repeat(MAX_MATH))), Some("equation"));
        let rows = " a \\\\ \\hline".repeat(MAX_ROWS + 1);
        let too_many = format!(r"\begin{{table}}[htbp]\centering\begin{{tabular}}{{|l|}}\hline{rows}\end{{tabular}}\caption{{P}}\end{{table}}");
        assert_eq!(object_line(&too_many), None);
        let wide = format!(r"\begin{{table}}[htbp]\centering\begin{{tabular}}{{|{}}}\hline {} \\ \hline\end{{tabular}}\caption{{P}}\end{{table}}", "l|".repeat(11), vec!["a"; 11].join(" & "));
        assert_eq!(object_line(&wide), None);
        assert!(plain_ok(&"č".repeat(MAX_PLAIN)) && !plain_ok(&"č".repeat(MAX_PLAIN + 1)));
    }

    #[test]
    fn objects_are_editable_blocks_and_figures_are_not_images() {
        let source = format!("{TABLE_HEAD}\n  {FIGURE}\n\\begin{{equation}} E = mc^2 \\end{{equation}}\n\\[x\\]\n\\[\\input{{x}}\\]\n");
        let blocks = blocks(&source, &[], true);
        let kinds: Vec<_> = blocks.iter().map(|b| b.kind).collect();
        assert_eq!(kinds, ["object", "object", "object", "object", "opaque"]);
        assert_eq!(blocks[1].text, FIGURE);
        let edit = blocks[1].edit.as_ref().unwrap();
        assert_eq!(edit.expected, FIGURE);
        assert_eq!(edit.from, source[..TABLE_HEAD.len() + 3].encode_utf16().count());
        assert!(blocks.iter().all(|b| b.level == 0 && b.image.is_none()));
        assert!(blocks[..4].iter().all(|b| b.edit.is_some()) && blocks[4].edit.is_none());
        assert!(super::blocks(&source, &[], false).iter().all(|b| b.edit.is_none()));
        // The figure's includegraphics is collected by tree-sitter but never becomes an editable crop.
        let item = parse_graphic(FIGURE, 0, FIGURE.find(COMMAND).unwrap(), FIGURE.find(r"\caption").unwrap());
        assert!(item.reason.is_some());
    }

    #[test]
    fn footnotes_and_inline_maths_are_top_level_paragraph_atoms() {
        for ok in [
            r"Text\footnote{Poznámka 50 \% \{x\}.} dál",
            r"Vzorec $\alpha + \beta^{2}$ a $x$.",
            r"\textbf{tučně} $E = mc^2$\footnote{Zdroj.}",
            r"Cena \$5 a $x$",
            r"\item Položka $x$\footnote{P.}",
        ] {
            assert!(inline_ok(ok, true) || list_line(ok), "{ok}");
        }
        for bad in [
            r"\textbf{a\footnote{x}}",
            r"\textit{$x$}",
            r"\footnote{}",
            r"\footnote{   }",
            r"\footnote{\textbf{x}}",
            r"\footnote{a{b}}",
            r"\footnote{50 %}",
            r"\footnote{a\space{}b}",
            r"\footnote{neuzavřená",
            r"a $x",
            r"$$",
            r"$ $",
            r"$\input{x}$",
            r"$a % b$",
            r"$\$$",
            r"$\frac{a}{b$",
        ] {
            assert!(!inline_ok(bad, true), "{bad}");
        }
        assert!(heading(r"\section{Úvod\footnote{x}}").is_none());
        assert!(heading(r"\section{Energie $E$}").is_none());
        assert!(heading(r"\section{Cena \$5}").is_some());
    }

    #[test]
    fn citations_are_recognised_only_in_canonical_form() {
        for ok in [
            r"Podle~\cite{a-b:c} platí \autocite{k1,k2}.",
            r"\cite{a, b}",
            r"Viz \parencite[s.~15]{k}, \cite[kap. 3, 50 \%]{k.2/x+y}",
            r"\textbf{x}~\cite{a}\newline b",
            r"\item viz~\cite{a}",
        ] {
            assert!(inline_ok(ok, true) || list_line(ok), "{ok}");
        }
        for bad in [
            r"\cite{}", r"\cite{a,}", r"\cite{a,  b}", r"\cite{ a}", r"\cite{a b}", r"\cite{a\b}", r"\cite{a", r"\cite[1]", r"\cite[]{a}", r"\cite[ ]{a}",
            r"\cite[a][b]{k}", r"\cite[[a]]{k}", r"\cite[\textbf{a}]{k}", r"\cite*{a}", r"\cites{a}", r"\textcite{a}", r"\nocite{a}", r"a~b", r"~\textbf{a}",
            r"\textbf{\cite{a}}", r"\cite{č}", r"\cite{-a}", "\\cite[s.\u{a0}1]{a}", r"\cite{a{b}}",
        ] {
            assert!(!inline_ok(bad, true), "{bad}");
        }
        assert!(heading(r"\section{Viz \cite{a}}").is_none());
        assert!(!inline_ok(&format!(r"\cite{{{}}}", "a".repeat(81)), true));
        assert_eq!(cite_len(r"~\cite[1]{ab} x"), Some(13));
        // The whole line of the test copy that shows a protected citation stays protected.
        assert_eq!(blocks("\\cite{lab-reference}\n", &[], true)[0].kind, "opaque");
        assert_eq!(blocks("Viz \\cite{lab-reference}.\n", &[], true)[0].kind, "text");
    }

    #[test]
    fn numbers_of_sources_come_from_one_plain_list() {
        let entry = |key: &str, options: &str| format!("    \\entry{{{key}}}{{book}}{{}}{{{options}}}\n      \\field{{title}}{{X}}\n    \\endentry\n");
        let list = |inner: &str| format!("\\refsection{{0}}\n  \\datalist[entry]{{nyt/global//global/global/global}}\n{inner}  \\enddatalist\n\\endrefsection\n");
        let two = list(&(entry("b", "") + &entry("a-1", "")));
        assert_eq!(bbl_numbers(&two).unwrap(), [("b".to_string(), "1".to_string()), ("a-1".to_string(), "2".to_string())]);
        assert!(bbl_numbers(&list(&entry("a", "skipbib=true"))).is_none());
        assert!(bbl_numbers(&(two.clone() + &two)).is_none());
        assert!(bbl_numbers(&two.replace("{title}", "{shorthand}")).is_none());
        assert_eq!(aux_cite(r"\bibcite{novak2020}{3}"), Some(("novak2020".into(), "3".into())));
        for bad in [r"\bibcite{a}{{1}{2020}{Novák}{}}", r"\bibcite{}{1}", r"\bibcite{a}"] { assert_eq!(aux_cite(bad), None, "{bad}"); }
    }

    #[test]
    fn only_bib_files_of_the_project_are_read_and_written() {
        let dir = scratch("bib");
        let root = approved_root(&dir).unwrap();
        fs::create_dir_all(root.join("literatura")).unwrap();
        let text = "\u{feff}@book{a,\r\n  title = {Ž}\r\n}\r\n";
        fs::write(root.join("literatura/zdroje.bib"), text).unwrap();
        fs::write(root.join("latin.bib"), [b'@', 0xe1]).unwrap();
        fs::write(root.join("main.tex"), "x").unwrap();
        let lab = LabRoot::only(Some(root.clone()));
        let place = root.to_string_lossy().into_owned();
        let read = |rel: &str| read_sources(&lab, &place, &[rel.to_string()]).unwrap().remove(0);
        let found = read("literatura/zdroje.bib");
        assert_eq!((found.text.as_str(), found.problem.is_none()), (text, true));
        for bad in ["main.tex", "../x.bib", "literatura/../latin.bib", "/x.bib", r"literatura\zdroje.bib", "C:/x.bib", "chybi.bib", "latin.bib", ".git/x.bib", "a/ /x.bib"] {
            assert!(read(bad).problem.is_some(), "{bad}");
            assert!(save_sources(&lab, &place, bad, "x".into(), found.revision.clone()).is_err(), "{bad}");
        }
        let next = format!("{text}\r\n@book{{b,\r\n  title = {{B}}\r\n}}\r\n");
        let revision = save_sources(&lab, &place, "literatura/zdroje.bib", next.clone(), found.revision.clone()).unwrap();
        assert_eq!(fs::read(root.join("literatura/zdroje.bib")).unwrap(), next.as_bytes());
        assert_eq!(read("literatura/zdroje.bib").revision, revision);
        // The file changed in the meantime: nothing is written.
        assert!(save_sources(&lab, &place, "literatura/zdroje.bib", "y".into(), found.revision).unwrap_err().starts_with("FILE_CONFLICT"));
        assert!(read_sources(&LabRoot::default(), &place, &["latin.bib".into()]).is_err());
        assert!(save_sources(&LabRoot::default(), &place, "literatura/zdroje.bib", "y".into(), revision).is_err());
        assert_eq!(fs::read(root.join("literatura/zdroje.bib")).unwrap(), next.as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pictures_of_the_author_are_read_only_inside_the_project() {
        let dir = scratch("picture");
        let root = approved_root(&dir).unwrap();
        fs::create_dir_all(root.join("grafy/vnoreny")).unwrap();
        let png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
        fs::write(root.join("grafy/a.png"), png).unwrap();
        fs::write(root.join("grafy/vnoreny/b.pdf"), b"%PDF-1.5").unwrap();
        fs::write(root.join("grafy/fake.png"), b"GIF89a").unwrap();
        let outside = scratch("picture-outside");
        fs::write(outside.join("c.png"), png).unwrap();
        let lab = LabRoot::only(Some(root.clone()));
        let place = root.to_string_lossy().into_owned();
        let read = |list: &[&str]| read_project_image(&lab, &place, &list.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        // The first candidate that exists, as TeX tries them.
        let found = read(&["grafy/a.jpg", "grafy/a.png"]).unwrap();
        assert_eq!((found.rel.as_str(), found.data.len()), ("grafy/a.png", png.len()));
        let pdf = read(&["grafy/vnoreny/b.pdf"]).unwrap();
        assert_eq!((pdf.rel.as_str(), pdf.data.is_empty()), ("grafy/vnoreny/b.pdf", true));
        assert!(read(&["grafy/fake.png"]).is_err());
        // A file that is not what its extension says is passed over for the next candidate.
        assert_eq!(read(&["grafy/fake.png", "grafy/a.png"]).unwrap().rel, "grafy/a.png");
        let up = format!("../{}/c.png", outside.file_name().unwrap().to_string_lossy());
        for bad in [up.as_str(), "grafy/../grafy/a.png", "/grafy/a.png", r"grafy\a.png", "C:/x.png", "grafy/a.gif", "grafy//a.png", "./grafy/a.png", "grafy/a.png.", "chybi.png"] {
            assert!(read(&[bad]).is_err(), "{bad}");
        }
        #[cfg(windows)]
        {
            // A junction inside the project that leads out of it is never followed.
            let link = root.join("odkaz");
            let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&outside).output();
            if made.is_ok_and(|o| o.status.success()) {
                assert!(read(&["odkaz/c.png"]).is_err());
            }
        }
        assert!(read_project_image(&LabRoot::default(), &place, &["grafy/a.png".into()]).is_err());
        assert!(read(&vec!["x.png"; 25]).is_err());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn labels_and_references_are_recognised_only_in_canonical_form() {
        let labelled = |line: &str, label: &str, tail: &str| line.replace(tail, &format!(r"\label{{{label}}}{tail}"));
        assert_eq!(object_line(&labelled(TABLE_HEAD, "tab:mereni-1", r"\end{table}")), Some("table"));
        assert_eq!(object_line(&labelled(FIGURE, "obr:a", r"\end{figure}")), Some("figure"));
        assert_eq!(object_line(r"\begin{equation} E = mc^2 \label{rov:1}\end{equation}"), Some("equation"));
        for bad in [
            labelled(TABLE_HEAD, "obr:a", r"\end{table}"),
            labelled(TABLE_HEAD, "tab:", r"\end{table}"),
            labelled(TABLE_HEAD, "tab:A", r"\end{table}"),
            labelled(TABLE_HEAD, "tab:a b", r"\end{table}"),
            labelled(TABLE_HEAD, &format!("tab:{}", "x".repeat(41)), r"\end{table}"),
            labelled(&labelled(TABLE_HEAD, "tab:a", r"\end{table}"), "tab:b", r"\end{table}"),
            r"\begin{equation}\label{rov:1}\end{equation}".into(),
            r"\begin{equation}x\label{rov:1} \end{equation}".into(),
            r"\[x\label{rov:1}\]".into(),
        ] {
            assert_eq!(object_line(&bad), None, "{bad}");
        }
        assert_eq!(heading(r"\section{Úvod}\label{kap:uvod}"), Some((1, 9, "Úvod")));
        assert_eq!(heading(r"\subsection{A \& B}\label{kap:a-b}"), Some((2, 12, r"A \& B")));
        for bad in [r"\section{A}\label{tab:a}", r"\section{A}\label{kap:a}x", r"\section{A\label{kap:a}}", r"\section{A} \label{kap:a}"] {
            assert!(heading(bad).is_none(), "{bad}");
        }
        for ok in [
            r"Viz tabulka~\ref{tab:a}.",
            r"Tabulka~\ref{tab:a} a obrázek~\ref{obr:b-2}, Obrázek~\ref{obr:b}",
            r"rovnice~(\ref{rov:1}) a (\ref{rov:1}), Rovnice~(\ref{rov:2})",
            r"v tabulce \ref{tab:a} (\ref{tab:a}) ((\ref{rov:1}))",
            r"kapitola~\ref{kap:uvod}",
            r"\ref{kap:uvod}",
            r"\item viz \ref{tab:a}",
        ] {
            assert!(inline_ok(ok, true) || list_line(ok), "{ok}");
        }
        for bad in [
            r"\ref{x}",
            r"\ref{tab:}",
            r"\ref{tab:A}",
            r"\ref{tab:a",
            r"\ref{rov:1}",
            r"(\ref{rov:1}",
            r"tabulka~\ref{obr:a}",
            r"tabulka~(\ref{tab:a})",
            r"tabulka~5",
            r"rovnice~\ref{rov:1}",
            r"\textbf{\ref{tab:a}}",
            r"\eqref{rov:1}",
            r"\label{tab:a}",
            r"\ref{tab:\input{x}}",
        ] {
            assert!(!inline_ok(bad, true), "{bad}");
        }
        assert!(heading(r"\section{Viz \ref{tab:a}}").is_none());
    }

    #[test]
    fn the_thesis_template_is_accepted_only_with_its_own_settings() {
        let main = |class: &str, pre: &str, body: &str| {
            format!("% x\n\\documentclass[{class}]{{tulthesis}}\n\\input{{nastaveni/balicky}}\n% y\n\\input{{nastaveni/udaje}}\n{pre}\\begin{{document}}\n\\ThesisStart{{male}}\n{body}\n\\end{{document}}\n")
        };
        for class in ["BP", "FM,DP"] {
            assert!(thesis_main(&main(class, "", "\\input{chapter}")));
            assert!(thesis_main(&main(class, "", "\\input{chapter}").replace('\n', "\r\n")));
        }
        for bad in [
            main("BP,\\x", "", "\\input{chapter}"),
            main("BP", "\\usepackage{x}\n", "\\input{chapter}"),
            main("BP", "\\renewcommand{\\section}{}\n", "\\input{chapter}"),
            main("BP", "", ""),
            main("BP", "", "\\input{chapter}\n\\input{chapter}"),
            main("BP", "", "\\input{chapter}\n\\input{jiny}"),
            main("BP", "", "\\def\\section{}\n\\input{chapter}"),
            main("BP", "", "x \\let\\textbf\\relax\n\\input{chapter}"),
            main("BP", "", "^^5cdef\n\\input{chapter}"),
            main("BP", "", "\\input{chapter}").replace("balicky", "jine"),
            main("BP", "", "\\input{chapter}").replace("tulthesis", "article"),
        ] {
            assert!(!thesis_main(&bad), "{bad}");
        }
        assert!(harmless("% \\def ok\n\\TULtitle{A \\& B}{C}"));
        assert!(!harmless("\\TULtitle{\\input{x}}{C}"));
        // A command name that only starts like a denied one is a different command.
        assert!(harmless("\\includegraphics{x}\\letter \\readme"));
    }

    #[test]
    fn a_thesis_has_chapters_and_only_unusual_citations_stay_protected() {
        assert_eq!(heading_in(r"\chapter{Úvod}\label{kap:uvod}", true), Some((1, 9, "Úvod")));
        assert_eq!(heading_in(r"\section{A}", true), Some((2, 9, "A")));
        assert_eq!(heading_in(r"\subsubsection{A}", true).map(|h| h.0), Some(4));
        assert_eq!(heading_in(r"\section{A}", false).map(|h| h.0), Some(1));
        assert!(heading_in(r"\chapter{A}", false).is_none());
        assert!(heading_in(r"\chapter*{A}", true).is_none());
        for ok in [r"Podle~\autocite{a-b:c} platí.", r"\cite{a,b}", r"X \textbf{y} \parencite{k1}, \cite{k2}."] {
            assert!(cited(ok), "{ok}");
        }
        for bad in ["Bez citace.", r"\cite{}", r"\cite{a\b}", r"\cite{a", r"\cite{a} \input{x}", r"\cite[1]{a}", r"\textbf{\cite{a}", r"\nocite{a}"] {
            assert!(!cited(bad), "{bad}");
        }
        let found = blocks_in("\\chapter{A}\n\nPodle~\\cite{a}.\n\nPodle \\textbf{\\cite{a}}.\n\nA~b \\cite{a}.\n", &[], true, true);
        let kinds: Vec<_> = found.iter().map(|b| (b.kind, b.level, b.edit.is_some())).collect();
        assert_eq!(kinds, [("heading", 1, true), ("text", 0, true), ("opaque", 0, false), ("opaque", 0, false)]);
        // A file that starts with a byte order mark: its first heading is editable too.
        let found = blocks_in("\u{feff}\\chapter{A}\r\n\r\nText.\r\n", &[], true, true);
        assert_eq!((found[0].kind, found[0].anchor.from, found[0].anchor.expected.as_str()), ("heading", 1, "\\chapter{A}"));
        assert_eq!(found[0].edit.as_ref().unwrap().from, 10);
    }

    fn scratch(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("tul-hybrid-lab-{tag}-{}-{nanos}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        dir
    }
    #[test]
    fn numbers_are_read_only_from_exact_aux_lines() {
        assert_eq!(aux_label(r"\newlabel{tab:a}{{1.2}{3}{\texorpdfstring {\x {\y }}{}Text 50~\% \textbf {t}}{table.1.2}{}}", false), Some(("tab:a".into(), "1.2".into())));
        assert_eq!(aux_label(r"\newlabel{kap:data}{{A}{5}{Data}{appendix.A}{}}", false), Some(("kap:data".into(), "A".into())));
        for bad in [
            r"\newlabel{fig:a}{{1}{3}}", r"\newlabel{tab:a}{{}{3}}", r"\newlabel{tab:a}{{\relax 1}{3}}", r"\newlabel{tab:a}{{1}",
            r"\newlabel{tab:a}", r"\newlabel{tab:A}{{1}{2}}", r"\newlabel{tab:a}{{123456789012345678901}{2}}", r" x\newlabel{tab:a}{{1}{2}}",
        ] {
            assert_eq!(aux_label(bad, false), None, "{bad}");
        }
        assert_eq!(
            aux_caption(r"\@writefile{lot}{\contentsline {table}{\numberline {1.1}{\ignorespaces \xpg@aux {}{czech}\ignorespaces A \{ B}}{3}{table.1.1}\protected@file@percent }"),
            Some(("table".into(), r"\ignorespaces \xpg@aux {}{czech}\ignorespaces A \{ B".into(), "1.1".into()))
        );
        assert_eq!(
            aux_caption(r"\@writefile{toc}{\contentsline {chapter}{\numberline {1}Úvod}{3}{chapter.1}\protected@file@percent }"),
            Some(("chapter".into(), "Úvod".into(), "1".into()))
        );
        for bad in [
            r"\@writefile{toc}{\contentsline {chapter}{Použitá literatura}{10}{chapter*.2}}",
            r"\@writefile{toc}{\contentsline {part}{\numberline {I}X}{1}{}}",
            r"\@writefile{lot}{\addvspace {10\p@ }}",
            r"\@writefile{lot}{\contentsline {table}{\numberline {1}bez skupiny}{1}{}}",
        ] {
            assert_eq!(aux_caption(bad), None, "{bad}");
        }
        assert_eq!(aux_input(r"\@input{kapitoly/uvod.aux}"), Some("kapitoly/uvod.aux"));
        for bad in [r"\@input{../x.aux}", r"\@input{/x.aux}", r"\@input{C:/x.aux}", r"\@input{a\b.aux}", r"\@input{x.tex}", r"\@input{a//b.aux}"] {
            assert_eq!(aux_input(bad), None, "{bad}");
        }
        assert_eq!(labels_in("a\\label{tab:x} \\label{fig:y}\n% \\label{tab:z}\n\\label{kap:b}"), ["tab:x", "kap:b"]);
    }

    #[test]
    fn numbers_need_a_finished_compile_and_stay_inside_the_project() {
        let dir = scratch("numbers").canonicalize().unwrap();
        assert!(!read_numbers(&dir).known);
        fs::create_dir_all(dir.join("build/kap")).unwrap();
        fs::write(dir.join("chapter.tex"), "\\label{tab:tady}").unwrap();
        fs::create_dir(dir.join("kap")).unwrap();
        fs::write(dir.join("kap/a.tex"), "\\chapter{A}\\label{kap:a}").unwrap();
        fs::write(dir.join("build/x.tex"), "\\label{kap:x}").unwrap();
        fs::write(dir.join("build/main.aux"), "\\newlabel{tab:tady}{{1.1}{2}}\r\n\\@input{kap/a.aux}\n\\@input{main.aux}\n\\@input{chybi.aux}\n").unwrap();
        fs::write(dir.join("build/kap/a.aux"), "\\newlabel{kap:a}{{2}{3}}\n").unwrap();
        let found = read_numbers(&dir);
        assert!(!found.known && found.labels.is_empty());
        assert_eq!(found.elsewhere, ["kap:a"]);
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(dir.join("build/main.pdf"), "%PDF").unwrap();
        let found = read_numbers(&dir);
        assert!(found.known);
        assert_eq!(found.labels, [("tab:tady".to_string(), "1.1".to_string()), ("kap:a".to_string(), "2".to_string())]);
        // A later compile that fails: the aux file is newer than the PDF.
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(dir.join("build/main.aux"), "\\newlabel{tab:tady}{{9}{2}}\n").unwrap();
        assert!(!read_numbers(&dir).known);
        fs::remove_dir_all(&dir).unwrap();
    }
    // WORD-START-002
    #[test]
    fn an_older_wizard_thesis_in_the_lab_documents_folder_is_adopted() {
        let base = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-adopt-{}", std::process::id()));
        let documents = base.join("dokumenty");
        let make = |dir: &Path, template: &str| {
            fs::create_dir_all(dir.join(".tulwriter")).unwrap();
            fs::write(dir.join(".tulwriter/project.json"), format!("{{\"main\":\"main.tex\",\"template\":\"{template}\"}}")).unwrap();
        };
        let thesis = documents.join("Prace");
        let semester = documents.join("Semestralka");
        let deeper = documents.join("slozka").join("Prace");
        let outside = base.join("jinde").join("Prace");
        make(&thesis, "tul-thesis");
        // WORD-SLIDES-001: the poster is the template the wizard makes that Word mode still leaves to LaTeX.
        make(&semester, "tul-poster");
        make(&deeper, "tul-thesis");
        make(&outside, "tul-thesis");
        let bare = documents.join("Bez");
        fs::create_dir_all(&bare).unwrap();
        let lab = LabRoot::default();
        lab.load(base.join("seznam.json"));
        for dir in [&semester, &deeper, &outside, &bare] {
            lab.adopt(&dir.to_string_lossy(), Some(&documents));
            assert!(!lab.allows(dir), "{}", dir.display());
        }
        // WORD-TEMPL-001a: a semester work and a blank document of the wizard are adopted like a thesis.
        for (name, template) in [("Semestralni", "tul-semester"), ("Prazdny", "blank"), ("Prezentace", "tul-presentation")] {
            let dir = documents.join(name);
            make(&dir, template);
            lab.adopt(&dir.to_string_lossy(), Some(&documents));
            assert!(lab.allows(&dir), "{template}");
        }
        // Without the Lab's settings nothing is adopted.
        lab.adopt(&thesis.to_string_lossy(), None);
        assert!(!lab.allows(&thesis));
        lab.adopt(&thesis.to_string_lossy(), Some(&documents));
        assert!(lab.allows(&thesis));
        // Remembered like a copy this app made: it survives a restart.
        let again = LabRoot::default();
        again.load(base.join("seznam.json"));
        assert!(again.allows(&thesis));
        // A broken project file is not the wizard's.
        fs::write(semester.join(".tulwriter/project.json"), "{template:tul-thesis").unwrap();
        lab.adopt(&semester.to_string_lossy(), Some(&documents));
        assert!(!lab.allows(&semester));
        // WORD-HINT-001: the reason Word mode gives for each.
        assert_eq!(refusal(&semester), "WORD_UNSUPPORTED:other", "a broken project file is not trusted for its template");
        make(&semester, "tul-semester");
        assert_eq!(refusal(&semester), "WORD_UNSUPPORTED:template:tul-semester");
        assert_eq!(refusal(&outside), "WORD_UNSUPPORTED:outside");
        assert_eq!(refusal(&bare), "WORD_UNSUPPORTED:other");
        make(&bare, "x\"<b>");
        assert_eq!(refusal(&bare), "WORD_UNSUPPORTED:other", "an odd template name is never passed on");
        // A poster the wizard made is remembered too, but Word mode still says it is LaTeX only;
        // WORD-TEMPL-001a: a semester work is not refused any more (its files are checked when Word mode reads them),
        // WORD-SLIDES-001: and neither is a presentation.
        lab.remember(&semester);
        assert!(lab.allows(&semester));
        assert_eq!(word_support(&lab, &semester), Ok(()));
        make(&semester, "tul-presentation");
        assert_eq!(word_support(&lab, &semester), Ok(()));
        make(&semester, "tul-poster");
        assert_eq!(word_support(&lab, &semester), Err("WORD_UNSUPPORTED:template:tul-poster".into()));
        assert_eq!(word_support(&lab, &thesis), Ok(()));
        assert_eq!(word_support(&lab, &outside), Err("WORD_UNSUPPORTED:outside".into()));
        // A remembered project of no wizard template (a ZIP import) is checked by its files later.
        lab.remember(&bare);
        assert_eq!(word_support(&lab, &bare), Ok(()));
        fs::remove_dir_all(&base).unwrap();
    }
    // WORD-TEMPL-001a
    #[test]
    fn a_semester_work_or_blank_document_of_the_wizard_is_a_paper_with_sections() {
        assert_eq!(first_class("% \\documentclass{x}\n\\documentclass[a4paper,12pt]{article}\n"), Some("article"));
        assert_eq!(first_class("\\documentclass{tulthesis}\n\\documentclass{article}"), Some("tulthesis"));
        assert_eq!(first_class("text"), None);
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-templ-{}", std::process::id()));
        fs::create_dir_all(dir.join(".tulwriter")).unwrap();
        let setup = |template: &str, main: &str| fs::write(dir.join(".tulwriter/project.json"), format!("{{\"main\":\"{main}\",\"template\":\"{template}\"}}")).unwrap();
        fs::write(dir.join("semestralni-prace.tex"), "\\documentclass[a4paper]{article}\n\\usepackage{tul-semestralni}\n\\begin{document}\n\\section{Úvod}\nText.\n\\end{document}\n").unwrap();
        setup("tul-semester", "semestralni-prace.tex");
        assert!(paper_main(&dir, "semestralni-prace.tex"));
        // Not the main file of project.json, another template, or no project file: no.
        setup("tul-semester", "main.tex");
        assert!(!paper_main(&dir, "semestralni-prace.tex"));
        setup("tul-presentation", "semestralni-prace.tex");
        assert!(!paper_main(&dir, "semestralni-prace.tex"));
        setup("blank", "semestralni-prace.tex");
        assert!(paper_main(&dir, "semestralni-prace.tex"));
        fs::write(dir.join("semestralni-prace.tex"), "\\documentclass{report}\n").unwrap();
        assert!(!paper_main(&dir, "semestralni-prace.tex"), "only article");
        fs::remove_file(dir.join(".tulwriter/project.json")).unwrap();
        fs::write(dir.join("semestralni-prace.tex"), "\\documentclass{article}\n").unwrap();
        assert!(!paper_main(&dir, "semestralni-prace.tex"), "an article without the wizard's project file");
        fs::remove_dir_all(&dir).unwrap();
    }
    // WORD-SLIDES-001
    #[test]
    fn a_presentation_of_the_wizard_is_a_paper_of_slides() {
        assert_eq!(first_class("\\AddToHook{x}{\n}\r\n\\documentclass[aspect169]{tulpresentation}\r\n"), Some("tulpresentation"));
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-slides-{}", std::process::id()));
        fs::create_dir_all(dir.join(".tulwriter")).unwrap();
        let setup = |template: &str, main: &str| fs::write(dir.join(".tulwriter/project.json"), format!("{{\"main\":\"{main}\",\"template\":\"{template}\"}}")).unwrap();
        let slides = "\\documentclass[aspect169]{tulpresentation}\r\n\\begin{document}\r\n\\begin{frame}{A}\r\nText.\r\n\\end{frame}\r\n\\end{document}\r\n";
        fs::write(dir.join("main.tex"), slides).unwrap();
        setup("tul-presentation", "main.tex");
        assert!(paper_main(&dir, "main.tex"));
        // Not the main file of project.json, another template, another class, or no project file: no.
        setup("tul-presentation", "jiny.tex");
        assert!(!paper_main(&dir, "main.tex"), "main file mismatch");
        setup("blank", "main.tex");
        assert!(!paper_main(&dir, "main.tex"), "a blank document is an article, not a presentation");
        setup("tul-poster", "main.tex");
        assert!(!paper_main(&dir, "main.tex"), "template mismatch");
        setup("tul-presentation", "main.tex");
        fs::write(dir.join("main.tex"), "\\documentclass{beamer}\n\\begin{document}\n\\end{document}\n").unwrap();
        assert!(!paper_main(&dir, "main.tex"), "only tulpresentation");
        fs::write(dir.join("main.tex"), "% \\documentclass{tulpresentation}\n\\documentclass{article}\n").unwrap();
        assert!(!paper_main(&dir, "main.tex"), "the class in a comment does not count");
        fs::write(dir.join("main.tex"), slides).unwrap();
        fs::remove_file(dir.join(".tulwriter/project.json")).unwrap();
        assert!(!paper_main(&dir, "main.tex"), "a presentation without the wizard's project file");
        fs::remove_dir_all(&dir).unwrap();
        // The project the wizard makes from the real template opens as a paper whose headings start at \section.
        let base = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-slides-starter-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let project = crate::workspace::create_starter(&base, "Prezentace", "tul-presentation").unwrap();
        let root = approved_root(&project).unwrap();
        assert!(paper_main(&root, "main.tex"));
        let lab = LabRoot::default();
        lab.load(base.join("seznam.json"));
        lab.remember(&root);
        assert_eq!(word_support(&lab, &root), Ok(()));
        let text = String::from_utf8(fs::read(root.join("main.tex")).unwrap()).unwrap();
        assert!(text.contains("\\begin{frame}") && text.contains("\r\n"), "the template's own main file, with its line endings");
        let ctx = Context { root: root.to_string_lossy().into(), rel: "main.tex".into(), source: text.replace("\r\n", "\n"),
            disk_revision: crate::documents::revision(text.as_bytes()), main: None };
        let found = analyze(&lab, &ctx, true).unwrap_or_else(|e| panic!("{e}"));
        assert!(found.paper && !found.thesis && found.blocks.is_empty());
        // The class of the template is never a file of the paper's setup.
        assert!(found.setup.iter().all(|t| !t.contains("\\ProvidesClass")));
        fs::remove_dir_all(&base).unwrap();
    }
    // WORD-MAIN-001
    #[test]
    fn a_paper_opens_only_in_a_copy_this_app_made() {
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-paper-{}", std::process::id()));
        fs::create_dir_all(dir.join("nastaveni")).unwrap();
        let text = "\\documentclass{tulthesis}\n\\usepackage{vlastni}\n\\input{nastaveni/balicky}\n\\begin{document}\nText.\n\\end{document}\n";
        fs::write(dir.join("prace.tex"), text).unwrap();
        fs::write(dir.join("chapter.tex"), "x").unwrap();
        fs::write(dir.join("dopis.tex"), "\\documentclass{article}\\begin{document}\\end{document}").unwrap();
        fs::write(dir.join("nastaveni/balicky.tex"), "\\newcommand{\\x}{y}").unwrap();
        fs::write(dir.join("vlastni.sty"), "\\catcode`\\@=11 \\def\\y{}").unwrap();
        fs::write(dir.join("tul.sty"), "\\catcode`\\~=12").unwrap();
        let ctx = |rel: &str, source: &str, disk: &str| Context {
            root: dir.to_string_lossy().into(), rel: rel.into(), source: source.into(),
            disk_revision: crate::documents::revision(disk.as_bytes()), main: None,
        };
        // Any other folder, for example a real thesis of the author, stays closed.
        assert!(analyze(&LabRoot::default(), &ctx("prace.tex", text, text), true).is_err());
        let lab = LabRoot::default();
        let list = dir.join("nastaveni/seznam.json");
        lab.load(list.clone());
        lab.remember(&dir);
        let found = analyze(&lab, &ctx("prace.tex", text, text), true).unwrap_or_else(|e| panic!("{e}"));
        assert!(found.paper && found.thesis && found.blocks.is_empty());
        assert_eq!(found.setup.len(), 2);
        assert!(found.setup.iter().any(|t| t.contains("newcommand")) && found.setup.iter().all(|t| !t.contains("catcode")));
        // Not the thesis, not its main file, or a file that changed on the disk meanwhile.
        for (rel, source) in [("dopis.tex", "x"), ("chapter.tex", "x"), ("../prace.tex", text), ("nastaveni/balicky.tex", "x")] {
            assert!(analyze(&lab, &ctx(rel, source, source), true).is_err(), "{rel}");
        }
        assert!(analyze(&lab, &ctx("prace.tex", text, "jine"), true).is_err());
        for bad in ["a\r\nb\n", "a\rb"] {
            fs::write(dir.join("prace.tex"), format!("{text}{bad}")).unwrap();
            assert!(analyze(&lab, &ctx("prace.tex", text, &format!("{text}{bad}")), true).is_err());
        }
        let big = format!("{text}%{}", "x".repeat(130 * 1024));
        fs::write(dir.join("prace.tex"), &big).unwrap();
        assert!(analyze(&lab, &ctx("prace.tex", &big, &big), true).is_err_and(|e| e.contains("128")));
        // The list survives a restart and holds nothing inside the project.
        let again = LabRoot::default();
        again.load(list);
        assert!(again.allows(&dir) && !again.allows(dir.parent().unwrap()));
        // Another folder at the same place is not the copy this app made.
        again.imported.lock().unwrap()[0].1 = "1".into();
        assert!(!again.allows(&dir));
        // A comment before the beginning and a file read in the middle of the text do not hide what is read.
        let late = "\\documentclass{tulthesis}\n% pred \\begin{document}\n\\usepackage{vlastni}\n\\begin{document}\n\\input{nastaveni/balicky}\n\\end{document}\n";
        fs::write(dir.join("prace.tex"), late).unwrap();
        assert_eq!(analyze(&lab, &ctx("prace.tex", late, late), true).unwrap_or_else(|e| panic!("{e}")).setup.len(), 2);
        fs::remove_dir_all(&dir).unwrap();
    }
    // WORD-FILES-001
    // WORD-FILES-002
    #[test]
    fn another_file_gets_only_the_one_label() {
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-label-{}", std::process::id()));
        fs::create_dir_all(dir.join("kap")).unwrap();
        fs::write(dir.join("prace.tex"), "\\documentclass{tulthesis}\n\\begin{document}\n\\input{kap/a}\n\\end{document}\n").unwrap();
        let text = "\u{feff}% x\r\n  \\section{Měření}  \r\nText.\r\n\\section{Jiný}\r\n";
        fs::write(dir.join("kap/a.tex"), text).unwrap();
        let lab = LabRoot::default();
        lab.load(dir.join("seznam.json"));
        let root = dir.to_string_lossy().into_owned();
        // Not an approved project yet.
        assert!(label_other(&lab, &root, "kap/a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}").is_err());
        lab.remember(&dir);
        for (rel, index, line, labelled) in [
            ("kap/a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}\input{x}"),
            ("kap/a.tex", 1, r"\section{Měření}", r"\section{Měřeni}\label{kap:mereni}"),
            ("kap/a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:Měření}"),
            ("kap/a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:a}\label{kap:b}"),
            ("kap/a.tex", 1, r"\section{Nic}", r"\section{Nic}\label{kap:nic}"),
            // Another line than the one the page showed.
            ("kap/a.tex", 3, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}"),
            ("kap/a.tex", 9, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}"),
            ("kap/a.tex", 2, "Text", r"Text\label{kap:t}"),
            ("../a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}"),
            ("kap\\a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}"),
            ("prace.sty", 1, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}"),
        ] {
            assert!(label_other(&lab, &root, rel, index, line, labelled).is_err(), "{rel} {labelled}");
            assert_eq!(fs::read_to_string(dir.join("kap/a.tex")).unwrap(), text);
        }
        label_other(&lab, &root, "kap/a.tex", 1, r"\section{Měření}", r"\section{Měření}\label{kap:mereni}").unwrap();
        assert_eq!(fs::read_to_string(dir.join("kap/a.tex")).unwrap(), text.replace(r"\section{Měření}", r"\section{Měření}\label{kap:mereni}"));
        // The same label twice is refused.
        assert!(label_other(&lab, &root, "kap/a.tex", 3, r"\section{Jiný}", r"\section{Jiný}\label{kap:mereni}").is_err());
        // A heading on the first line, after a BOM: the BOM stays where it was.
        fs::write(dir.join("kap/b.tex"), "\u{feff}\\section{Prvni}\n").unwrap();
        label_other(&lab, &root, "kap/b.tex", 0, r"\section{Prvni}", r"\section{Prvni}\label{kap:prvni}").unwrap();
        assert_eq!(fs::read_to_string(dir.join("kap/b.tex")).unwrap(), "\u{feff}\\section{Prvni}\\label{kap:prvni}\n");
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn subfiles_and_imports_are_read_from_their_folders() {
        let kap = vec!["kap".to_string()];
        let names = |text: &str, stack: &[String]| { let mut n: Vec<String> = reads_in(text, stack).into_iter().filter(|(_, p, _)| !p).map(|(n, _, _)| n).collect(); n.sort(); n.dedup(); n };
        assert_eq!(names("\\subfile{a}\n\\input{b}", &kap), ["a.tex", "b.tex", "kap/a.tex", "kap/b.tex"]);
        assert_eq!(names("\\import{c/}{d}\n\\subimport{e}{f.tex}", &kap), ["c/d.tex", "kap/e/f.tex"]);
        assert_eq!(names("\\subfile{kap/a}\n\\input{b}", &[]), ["b.tex", "kap/a.tex"]);
        assert_eq!(names("% \\import{c/}{d}\n\\import{../}{g}\n\\subfile{../h}\n\\input{/x}", &[]), Vec::<String>::new());
        // The folders inside: a nested \subimport goes deeper, a subfile looks next to itself.
        let inner = vec!["kap/c".to_string(), "kap".to_string()];
        assert_eq!(reads_in("\\subimport{e/}{f}", &inner), [("kap/c/e/f.tex".to_string(), false, vec!["kap/c/e".to_string(), "kap/c".into(), "kap".into()])]);
        assert_eq!(reads_in("\\subfile{kap/a}", &[]), [("kap/a.tex".to_string(), false, kap.clone())]);
    }
    #[test]
    fn a_chapter_opens_as_a_part_of_its_paper() {
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-files-{}", std::process::id()));
        for d in ["kapitoly", "nastaveni", "build"] { fs::create_dir_all(dir.join(d)).unwrap(); }
        let main = "\\documentclass{tulthesis}\n\\input{nastaveni/balicky}\n\\begin{document}\n\\input{./kapitoly/uvod}\n\\include{kapitoly/zaver}\n% \\input{kapitoly/stara}\n\\end{document}\n";
        fs::write(dir.join("prace.tex"), main).unwrap();
        fs::write(dir.join("nastaveni/balicky.tex"), "\\newcommand{\\x}{y}").unwrap();
        fs::write(dir.join("kapitoly/uvod.tex"), "\\chapter{Úvod}\r\n\\input{kapitoly/cast}\r\n").unwrap();
        fs::write(dir.join("kapitoly/cast.tex"), "Část. \\label{kap:cast}\n").unwrap();
        fs::write(dir.join("kapitoly/zaver.tex"), b"\\chapter{Z\xe1v\xecr}\n").unwrap();
        fs::write(dir.join("kapitoly/stara.tex"), "Stará.\n\\label{tab:stara}\n").unwrap();
        fs::write(dir.join("prace.sty"), "").unwrap();
        let lab = LabRoot::default();
        lab.load(dir.join("nastaveni/seznam.json"));
        lab.remember(&dir);
        let ask = |rel: &str, source: &str, disk: &[u8], main: Option<&str>| analyze(&lab, &Context {
            root: dir.to_string_lossy().into(), rel: rel.into(), source: source.into(),
            disk_revision: crate::documents::revision(disk), main: main.map(String::from),
        }, true);
        let names = |a: &Analysis| { let mut n: Vec<_> = a.files.iter().map(|f| f.rel.clone()).collect(); n.sort(); n };
        let whole = ask("prace.tex", main, main.as_bytes(), None).unwrap_or_else(|e| panic!("{e}"));
        assert!(whole.main.is_none());
        assert_eq!(names(&whole), ["kapitoly/cast.tex", "kapitoly/uvod.tex", "kapitoly/zaver.tex", "nastaveni/balicky.tex"]);
        // A file that is not UTF-8 is shown as locked, the others are not.
        assert!(whole.files.iter().all(|f| f.problem.is_some() == (f.rel == "kapitoly/zaver.tex")));
        let disk = fs::read(dir.join("kapitoly/uvod.tex")).unwrap();
        // The text in the editor decides what the chapter reads, not the one on the disk.
        let part = ask("kapitoly/uvod.tex", "\\chapter{Nový}\n", &disk, Some("prace.tex")).unwrap_or_else(|e| panic!("{e}"));
        assert!(part.paper && part.main.as_ref().is_some_and(|m| m.rel == "prace.tex" && m.text == main));
        assert_eq!(names(&part), ["kapitoly/zaver.tex", "nastaveni/balicky.tex"]);
        assert!(part.setup.iter().any(|t| t == main) && !part.setup.iter().any(|t| t.contains("Úvod")));
        // Without a main file, with a wrong one, not a part of the paper, outside, or changed on the disk.
        let stara = fs::read(dir.join("kapitoly/stara.tex")).unwrap();
        for (rel, data, main) in [("kapitoly/uvod.tex", &disk, None), ("kapitoly/uvod.tex", &disk, Some("kapitoly/cast.tex")), ("kapitoly/uvod.tex", &disk, Some("../prace.tex")),
            ("kapitoly/stara.tex", &stara, Some("prace.tex")), ("kapitoly/../kapitoly/uvod.tex", &disk, Some("prace.tex")), ("kapitoly/uvod.tex", &stara, Some("prace.tex"))] {
            assert!(ask(rel, "x", data, main).is_err(), "{rel} {main:?}");
        }
        // A chapter that the editor holds is not "elsewhere", also in a folder.
        fs::write(dir.join("build/prace.aux"), "").unwrap();
        fs::write(dir.join("build/prace.pdf"), "x").unwrap();
        assert_eq!(read_numbers_of(&dir, Some("prace.tex"), Some("kapitoly/cast.tex")).elsewhere, ["tab:stara"]);
        assert_eq!(read_numbers_of(&dir, Some("prace.tex"), None).elsewhere, ["kap:cast", "tab:stara"]);
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn a_reference_to_a_page_gets_it_from_the_aux() {
        let place = |line: &str| aux_place(line).map(|(id, page, anchor)| format!("{id} {page} {anchor}"));
        assert_eq!(place(r"\newlabel{sec:ab}{{1.3}{6}{Tabulky \textbf {x}}{section.1.3}{}}").as_deref(), Some("sec:ab 6 section.1.3"));
        assert_eq!(place(r"\newlabel{eq:a}{{2.1}{7}{}{equation.2.1}{}}").as_deref(), Some("eq:a 7 equation.2.1"));
        // Without hyperref there is no kind; a strange one is left out.
        assert_eq!(place(r"\newlabel{a}{{1}{iv}}").as_deref(), Some("a iv "));
        assert_eq!(place(r"\newlabel{a}{{1}{4}{}{x\y}{}}").as_deref(), Some("a 4 "));
        for bad in [r"\newlabel{a}{{1}}", r"\newlabel{a}{{1}{\relax }}", r"\newlabel{a}", r"\bibcite{a}{{1}{4}}"] {
            assert_eq!(place(bad), None, "{bad}");
        }
    }

    #[test]
    fn numbers_of_an_imported_paper_come_from_its_own_aux() {
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("lab-paper-aux-{}", std::process::id()));
        fs::create_dir_all(dir.join("build")).unwrap();
        fs::write(dir.join("build/prace.aux"), "\\newlabel{volby}{{3}{9}}\n\\newlabel{kap:a}{{4}{9}}\n\\newlabel{a b}{{5}{9}}\n").unwrap();
        fs::write(dir.join("build/prace.pdf"), "x").unwrap();
        let found = read_numbers_of(&dir, Some("prace.tex"), None);
        assert!(found.known);
        assert_eq!(found.labels, [("volby".to_string(), "3".to_string()), ("kap:a".to_string(), "4".to_string())]);
        assert_eq!(found.places, [("volby".to_string(), "9".to_string(), String::new()), ("kap:a".to_string(), "9".to_string(), String::new())]);
        assert!(!read_numbers_of(&dir, None, None).known);
        fs::remove_dir_all(&dir).unwrap();
    }
    const PNG_BYTES: &[u8] = &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
    const JPG_BYTES: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16];

    #[test]
    fn imported_file_names_are_sanitised() {
        for (stem, want) in [
            ("Měření účinnosti č. 2", "Mereni-ucinnosti-c-2"),
            ("Žluťoučký kůň", "Zlutoucky-kun"),
            ("  ..//  ", "obrazek"),
            ("", "obrazek"),
            ("a__b--c", "a__b-c"),
            ("中文", "obrazek"),
            ("nul", "nul-obrazek"),
            ("COM1", "COM1-obrazek"),
        ] {
            assert_eq!(sanitize_stem(stem), want, "{stem}");
        }
        let long = sanitize_stem(&"a".repeat(100));
        assert_eq!(long.len(), 60);
        assert!(file_name_ok(&format!("{long}-9999.jpeg")));
    }

    #[test]
    fn image_import_never_overwrites_and_assets_are_checked() {
        let base = scratch("import");
        let result = std::panic::catch_unwind(|| {
            let project = base.join("projekt");
            fs::create_dir(&project).unwrap();
            let src = base.join("Fotka č.1.PNG");
            fs::write(&src, PNG_BYTES).unwrap();
            let jpg = base.join("snímek.jpeg");
            fs::write(&jpg, JPG_BYTES).unwrap();
            let fake = base.join("fake.png");
            fs::write(&fake, b"GIF89a").unwrap();
            let gif = base.join("x.gif");
            fs::write(&gif, b"GIF89a").unwrap();

            let dir = asset_dir(&approved_root(&project).unwrap(), true).unwrap();
            let existing = dir.join("Fotka-c-1.png");
            fs::write(&existing, b"keep").unwrap();
            assert_eq!(copy_image(&dir, &src).unwrap(), "obrazky/Fotka-c-1-2.png");
            assert_eq!(copy_image(&dir, &src).unwrap(), "obrazky/Fotka-c-1-3.png");
            assert_eq!(fs::read(&existing).unwrap(), b"keep");
            assert_eq!(fs::read(dir.join("Fotka-c-1-2.png")).unwrap(), PNG_BYTES);
            assert_eq!(copy_image(&dir, &jpg).unwrap(), "obrazky/snimek.jpeg");
            assert!(copy_image(&dir, &fake).is_err());
            assert!(copy_image(&dir, &gif).is_err());
            assert!(copy_image(&dir, Path::new("relative.png")).is_err());
            assert!(copy_image(&dir, &base.join("missing.png")).is_err());
            assert!(copy_image(&dir, &base).is_err());

            // Through the command entry points, with the project as the approved lab root.
            let root = approved_root(&project).unwrap();
            let lab = LabRoot::only(Some(root.clone()));
            let root_str = project.to_str().unwrap();
            assert_eq!(import_image(&lab, root_str, src.to_str().unwrap()).unwrap(), "obrazky/Fotka-c-1-4.png");
            assert_eq!(read_asset(&lab, root_str, "obrazky/Fotka-c-1-4.png").unwrap(), PNG_BYTES);
            assert_eq!(read_asset(&lab, root_str, "obrazky/snimek.jpeg").unwrap(), JPG_BYTES);
            assert!(read_asset(&lab, root_str, "obrazky/Fotka-c-1.png").is_err()); // "keep" has no PNG magic
            assert!(read_asset(&lab, root_str, "obrazky/../projekt/obrazky/snimek.jpeg").is_err());
            assert!(read_asset(&lab, root_str, "obrazky/missing.png").is_err());
            assert!(read_asset(&lab, root_str, "snimek.jpeg").is_err());
            let other = LabRoot::only(Some(base.canonicalize().unwrap()));
            assert!(read_asset(&other, root_str, "obrazky/snimek.jpeg").is_err());
            assert!(import_image(&LabRoot::only(None), root_str, src.to_str().unwrap()).is_err());
            let names: std::collections::BTreeSet<_> =
                fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
            assert_eq!(
                names.into_iter().collect::<Vec<_>>(),
                ["Fotka-c-1-2.png", "Fotka-c-1-3.png", "Fotka-c-1-4.png", "Fotka-c-1.png", "snimek.jpeg"]
            );
        });
        fs::remove_dir_all(&base).unwrap();
        if let Err(e) = result {
            std::panic::resume_unwind(e);
        }
    }
}
