//! How a TUL thesis is compiled. Nothing here ever writes to the user's project: an imported project
//! (a ZIP from Overleaf) stays byte for byte the same and can go back there.
use crate::workspace::ProjectBuild;
use std::path::Path;

/// LaTeX since 2023-06 takes away the paragraph spacing at the top of a minipage. With titlesec it takes it away in the
/// whole minipage, so the declaration, abstract and acknowledgement of tulthesis lose the spacing the template asks for.
/// For the moment of that check the "top of a minipage" flag is off; right after it the flag is back as it was.
/// `\csname` keeps it free of `@` and of a bare `\iffalse`, so an older LaTeX can skip it.
const SPACING: &str = concat!(
    r"\ifdefined\AddToHook",
    r"\AddToHook{para/before}{\global\expandafter\let\csname TULWminipage\expandafter\endcsname\csname if@minipage\endcsname",
    r"\global\expandafter\let\csname if@minipage\expandafter\endcsname\csname iffalse\endcsname}",
    r"\AddToHook{para/begin}{\global\expandafter\let\csname if@minipage\expandafter\endcsname\csname TULWminipage\endcsname}",
    r"\fi",
);

const LIMIT: u64 = 4 * 1024 * 1024;

/// The text without comments; `\%` is not a comment.
pub(crate) fn code(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.lines() {
        let bytes = line.as_bytes();
        let mut slashes = 0;
        let mut end = line.len();
        for (i, b) in bytes.iter().enumerate() {
            if *b == b'%' && slashes % 2 == 0 {
                end = i;
                break;
            }
            slashes = if *b == b'\\' { slashes + 1 } else { 0 };
        }
        out.push_str(&line[..end]);
        out.push('\n');
    }
    out
}

fn read(root: &Path, rel: &str) -> Option<String> {
    let path = crate::resolve(&root.to_string_lossy(), rel).ok()?;
    let meta = std::fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > LIMIT { return None; }
    Some(String::from_utf8_lossy(&std::fs::read(path).ok()?).into_owned())
}

/// The arguments of `\name[...]{here}`.
fn arguments<'a>(text: &'a str, name: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find(name) {
        rest = &rest[at + name.len()..];
        let mut after = rest.trim_start();
        if after.starts_with('[') {
            let Some(end) = after.find(']') else { break };
            after = after[end + 1..].trim_start();
        }
        if let Some(group) = after.strip_prefix('{') {
            if let Some(end) = group.find('}') { out.push(group[..end].trim()); }
        }
    }
    out
}

struct Document {
    thesis: bool,
    /// The preamble and the files it reads directly.
    preamble: String,
    body: String,
    magic: Option<String>,
}

fn document(root: &Path, input: &str) -> Option<Document> {
    let text = read(root, input)?;
    let magic = text.lines().take(20).find_map(|l| {
        let l = l.trim_start_matches('\u{feff}').trim_start().strip_prefix('%')?.trim().to_ascii_lowercase();
        let (key, value) = l.strip_prefix('!')?.split_once('=')?;
        ["texprogram", "texts-program"].contains(&key.split_whitespace().collect::<String>().as_str()).then(|| value.trim().to_string())
    });
    let code = code(&text);
    let (preamble, body) = code.split_once(r"\begin{document}").unwrap_or((&code, ""));
    let thesis = arguments(preamble, r"\documentclass").first() == Some(&"tulthesis");
    let mut whole = preamble.to_string();
    for name in arguments(preamble, r"\input").into_iter().take(20) {
        let file = if name.ends_with(".tex") { name.to_string() } else { format!("{name}.tex") };
        if let Some(text) = read(root, &file) { whole.push_str(&self::code(&text)); }
    }
    Some(Document { thesis, preamble: whole, body: body.to_string(), magic })
}

/// The project files a preamble reads, with whether it is a package. Names only; nothing is opened here.
pub(crate) fn reads(text: &str) -> Vec<(String, bool)> {
    let text = code(text);
    let mut out = Vec::new();
    for name in [r"\input", r"\include"].iter().flat_map(|c| arguments(&text, c)) {
        out.push((if name.ends_with(".tex") || name.ends_with(".sty") { name.to_string() } else { format!("{name}.tex") }, false));
    }
    for names in [r"\usepackage", r"\RequirePackage"].iter().flat_map(|c| arguments(&text, c)) {
        out.extend(names.split(',').map(|n| (format!("{}.sty", n.trim()), true)));
    }
    out
}

pub(crate) fn is_thesis(root: &Path, input: &str) -> bool {
    document(root, input).is_some_and(|d| d.thesis)
}

/// How to compile a project that has no settings of its own (a ZIP from Overleaf). None = as before.
pub(crate) fn detect(root: &Path, input: &str) -> Option<ProjectBuild> {
    let doc = document(root, input)?;
    let packages: Vec<&str> = arguments(&doc.preamble, r"\usepackage").into_iter().flat_map(|p| p.split(',')).map(str::trim).collect();
    let uses = |names: &[&str]| packages.iter().any(|p| names.contains(p));
    let engine = match doc.magic.as_deref() {
        Some(m @ ("xelatex" | "lualatex" | "pdflatex")) => m,
        _ if uses(&["xltxtra", "xunicode", "xevlna", "xecjk"]) => "xelatex",
        _ if uses(&["luacode", "luatextra", "luainputenc"]) => "lualatex",
        _ if uses(&["fontspec", "polyglossia", "unicode-math", "mathspec"]) => "xelatex",
        // The TUL template is meant for XeLaTeX; pdfLaTeX needs inputenc.
        _ if doc.thesis && !uses(&["inputenc"]) => "xelatex",
        _ if doc.thesis => "pdflatex",
        _ => return None,
    };
    let bibliography = if doc.preamble.contains(r"\addbibresource") {
        let compact: String = doc.preamble.chars().filter(|c| !c.is_whitespace()).collect();
        Some(if compact.contains("backend=bibtex") { "bibtex" } else { "biber" })
    } else if !arguments(&doc.body, r"\bibliography").is_empty() { Some("bibtex") } else { None };
    Some(ProjectBuild { main: input.into(), engine: engine.into(), bibliography: bibliography.map(String::from), template: "imported".into() })
}

/// What TeX gets on its command line: the file itself, or for a thesis the file with the template's spacing kept.
/// The job name is returned when it has to be given (otherwise it would come from the first file on the line).
pub(crate) fn command_line(root: &Path, input: &str) -> (String, Option<String>) {
    let plain = (input.to_string(), None);
    let safe = input.chars().all(|c| c.is_alphanumeric() || "_-./ ".contains(c)) && !input.starts_with('-');
    let Some(stem) = Path::new(input).file_stem().map(|s| s.to_string_lossy().into_owned()) else { return plain };
    if !safe || !is_thesis(root, input) { return plain; }
    (format!(r"{SPACING}\input{{{input}}}"), Some(stem))
}

/// The project's own settings, read by workspace::project_build.
pub(crate) const PROJECT_FILE: &str = ".tulwriter/project.json";

/// PROJECT_FILE after `from` (the main file or a folder above it) moves to `to`; only the name of the main file changes.
/// None = there are no settings or they are about another file.
pub(crate) fn moved_main(root: &Path, from: &str, to: &str) -> Result<Option<String>, String> {
    let plain = |p: &str| p.replace('\\', "/").split('/').filter(|c| !c.is_empty() && *c != ".").collect::<Vec<_>>().join("/");
    let (from, to) = (plain(from), plain(to));
    let Some(text) = read(root, PROJECT_FILE) else { return Ok(None) };
    let Ok(serde_json::Value::Object(mut settings)) = serde_json::from_str::<serde_json::Value>(&text) else { return Ok(None) };
    let Some(main) = settings.get("main").and_then(|m| m.as_str()).map(String::from) else { return Ok(None) };
    let new = match plain(&main).strip_prefix(&from) {
        Some("") => to,
        Some(rest) if rest.starts_with('/') => format!("{to}{rest}"),
        _ => return Ok(None),
    };
    settings.insert("main".into(), new.clone().into());
    let quoted = |s: &str| serde_json::to_string(s).map_err(|e| e.to_string());
    // In place, so that the order and layout of the file stay as they are.
    for (at, _) in text.match_indices("\"main\"") {
        let after = &text[at + 6..];
        let Some(value) = after.trim_start().strip_prefix(':').map(str::trim_start).filter(|v| v.starts_with(&quoted(&main).unwrap_or_default())) else { continue };
        let start = text.len() - value.len();
        let moved = format!("{}{}{}", &text[..start], quoted(&new)?, &text[start + quoted(&main)?.len()..]);
        if serde_json::from_str::<serde_json::Value>(&moved).is_ok_and(|v| v.as_object() == Some(&settings)) { return Ok(Some(moved)); }
    }
    serde_json::to_string_pretty(&settings).map(Some).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let path = dir.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        dir
    }
    fn found(main: &str) -> Option<(String, Option<String>)> {
        let dir = project(&[("main.tex", main)]);
        detect(dir.path(), "main.tex").map(|b| (b.engine, b.bibliography))
    }
    fn some(engine: &str, bib: Option<&str>) -> Option<(String, Option<String>)> {
        Some((engine.into(), bib.map(String::from)))
    }

    #[test]
    fn imported_projects_get_the_engine_they_need() {
        assert_eq!(found("\u{feff}\\documentclass[FM,BP]{tulthesis}\r\n\\usepackage{polyglossia}\r\n\\usepackage[\r\n backend=biber\r\n]{biblatex}\r\n\\addbibresource{a.bib}\\begin{document}\\end{document}"), some("xelatex", Some("biber")));
        assert_eq!(found("\\documentclass{tulthesis}\\begin{document}\\bibliography{a}\\end{document}"), some("xelatex", Some("bibtex")));
        assert_eq!(found("\\documentclass{tulthesis}\\usepackage[czech]{babel}\\usepackage[utf8]{inputenc}\\begin{document}\\end{document}"), some("pdflatex", None));
        assert_eq!(found("\\documentclass{article}\\usepackage{graphicx, fontspec}\\begin{document}\\end{document}"), some("xelatex", None));
        assert_eq!(found("% !TeX program = lualatex\n\\documentclass{article}\\begin{document}\\end{document}"), some("lualatex", None));
        // Everything else is compiled as before; comments and the text of the document decide nothing.
        for old in ["\\documentclass{article}\\begin{document}x\\end{document}", "% \\usepackage{fontspec}\n\\documentclass{article}\\begin{document}\\end{document}",
            "\\documentclass{article}\\begin{document}\\verb|\\usepackage{fontspec}|\\end{document}", "% !TeX program = sh evil\n\\documentclass{article}"] {
            assert_eq!(found(old), None, "{old}");
        }
        assert!(detect(Path::new("."), "../outside.tex").is_none());
    }

    #[test]
    fn the_settings_follow_the_main_file() {
        let json = "{\r\n  \"template\": \"main\",\r\n  \"main\" : \"text/main.tex\",\r\n  \"engine\": \"xelatex\"\r\n}";
        let dir = project(&[(PROJECT_FILE, json), ("text/main.tex", "x")]);
        let moved = |from: &str, to: &str| moved_main(dir.path(), from, to).unwrap();
        assert_eq!(moved("text/main.tex", "text/práce.tex").unwrap(), json.replace("text/main.tex", "text/práce.tex"));
        assert_eq!(moved("text", "kapitoly/a").unwrap(), json.replace("text/main.tex", "kapitoly/a/main.tex"));
        for other in ["text/main", "tex", "text/jiny.tex", "main.tex"] { assert_eq!(moved(other, "x"), None, "{other}"); }
        assert_eq!(moved_main(project(&[("main.tex", "x")]).path(), "main.tex", "a.tex").unwrap(), None);
    }

    #[test]
    fn packages_in_a_file_of_the_preamble_count() {
        let dir = project(&[("main.tex", "\\documentclass{tulthesis}\n\\input{nastaveni/balicky}\n\\begin{document}\\end{document}"),
            ("nastaveni/balicky.tex", "\\usepackage{polyglossia}\\usepackage[backend=biber]{biblatex}\\addbibresource{x.bib}")]);
        assert_eq!(detect(dir.path(), "main.tex").unwrap().bibliography.as_deref(), Some("biber"));
    }

    #[test]
    fn only_a_thesis_gets_the_spacing() {
        let dir = project(&[("práce.tex", "\\documentclass[BP]{tulthesis}"), ("a.tex", "% \\documentclass{tulthesis}\n\\documentclass{article}"), ("x#1.tex", "\\documentclass{tulthesis}")]);
        let (line, job) = command_line(dir.path(), "práce.tex");
        assert!(line.starts_with(r"\ifdefined\AddToHook") && line.ends_with(r"\fi\input{práce.tex}"), "{line}");
        assert!(!line.contains('"') && !line.contains('%'), "{line}");
        assert_eq!(job.as_deref(), Some("práce"));
        for plain in ["a.tex", "x#1.tex", "missing.tex"] {
            assert_eq!(command_line(dir.path(), plain), (plain.to_string(), None));
        }
    }
}
