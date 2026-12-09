//! Local patches for the fixed TUL thesis declarations (main.tex and nastaveni/udaje.tex), never a TeX serializer.
use crate::document_metadata::{active, decode, UNSUPPORTED};
use crate::semester::{plain, tex_text};
use crate::template_details::{TemplateDetails, ThesisDetails};
use serde::{Deserialize, Serialize};
use std::ops::Range;

const MAIN: &str = "main.tex";
const DATA: &str = "nastaveni/udaje.tex";
const ATTACHMENTS: &str = "prilohy";
const ARCHIVE: &[u8] = include_bytes!("../../resources/templates/thesis-tul.zip");
const PDF_LIMIT: u64 = 50 * 1024 * 1024;
const GROUPING: [&str; 6] = ["\\catcode", "\\csname", "\\begingroup", "\\endgroup", "\\bgroup", "\\egroup"];
/// Text TeX skips: a declaration there would be patched while the real one stays.
const INACTIVE: [&str; 3] = ["\\iffalse", "\\begin{comment}", "\\if0"];
const UNITS: [&str; 9] = ["FS", "FT", "FP", "EF", "FA", "FUA", "FM", "FZS", "CXI"];

/// Declarations of udaje.tex in the order of `DataSpans`; the branch is the only optional one.
const DATA_NAMES: [(&str, usize); 6] = [("TULtitle", 2), ("TULauthor", 1), ("TULprogramme", 3), ("TULbranch", 3), ("TULsupervisor", 1), ("TULyear", 1)];
const BRANCH: usize = 3;

/// One found declaration: its whole line and the inside of each brace group.
#[derive(Clone, Debug)]
struct Found { line: Range<usize>, args: Vec<Range<usize>> }

fn mentions(clean: &str, name: &str) -> usize {
    let token = format!("\\{name}");
    clean.match_indices(&token).filter(|(at, _)| !clean[at + token.len()..].chars().next().is_some_and(|c| c.is_ascii_alphabetic())).count()
}

/// Brace depth change of an active line; escaped braces do not count.
fn depth_after(clean: &str, mut depth: usize) -> Result<usize, String> {
    let mut escaped = false;
    for c in clean.chars() {
        if escaped { escaped = false; continue; }
        match c {
            '\\' => escaped = true,
            '{' => depth += 1,
            '}' => depth = depth.checked_sub(1).ok_or(UNSUPPORTED)?,
            _ => {},
        }
    }
    Ok(depth)
}

/// `{a}{b}…` directly from `at`, then only white space to the end of the line.
fn groups(clean: &str, mut at: usize, count: usize) -> Result<Vec<Range<usize>>, String> {
    let mut args = Vec::new();
    for _ in 0..count {
        if !clean[at..].starts_with('{') { return Err(UNSUPPORTED.into()); }
        let start = at + 1;
        let (mut depth, mut escaped, mut end) = (1, false, None);
        for (i, c) in clean[start..].char_indices() {
            if escaped { escaped = false; continue; }
            match c {
                '\\' => escaped = true,
                '{' => depth += 1,
                '}' => { depth -= 1; if depth == 0 { end = Some(start + i); break; } },
                _ => {},
            }
        }
        let end = end.ok_or(UNSUPPORTED)?;
        args.push(start..end);
        at = end + 1;
    }
    if !clean[at..].trim().is_empty() { return Err(UNSUPPORTED.into()); }
    Ok(args)
}

fn data_spans(source: &str) -> Result<Vec<Option<Found>>, String> {
    let mut found: Vec<Option<Found>> = vec![None; DATA_NAMES.len()];
    let mut count = [0; DATA_NAMES.len()];
    let (mut offset, mut depth) = (0, 0usize);
    for line in source.split_inclusive('\n') {
        let clean = active(line);
        let lead = clean.len() - clean.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}').len();
        if GROUPING.iter().chain(INACTIVE.iter()).any(|t| clean.contains(t)) || clean.contains("\\begin{document}") { return Err(UNSUPPORTED.into()); }
        for (i, (name, args)) in DATA_NAMES.iter().enumerate() {
            count[i] += mentions(clean, name);
            let prefix = format!("\\{name}{{");
            if !clean[lead..].starts_with(&prefix) { continue; }
            if depth != 0 || found[i].is_some() { return Err(UNSUPPORTED.into()); }
            let ranges = groups(clean, lead + prefix.len() - 1, *args)?;
            found[i] = Some(Found { line: offset..offset + line.len(), args: ranges.into_iter().map(|r| offset + r.start..offset + r.end).collect() });
        }
        depth = depth_after(clean, depth)?;
        offset += line.len();
    }
    if depth != 0 { return Err(UNSUPPORTED.into()); }
    for (i, n) in count.iter().enumerate() {
        let wanted = if found[i].is_some() { 1 } else { 0 };
        if *n != wanted || (i != BRANCH && wanted == 0) { return Err(UNSUPPORTED.into()); }
    }
    Ok(found)
}

/// `\documentclass[…]{tulthesis}` in the preamble and `\ThesisStart{…}` at the top level of the body.
fn main_spans(source: &str) -> Result<(Range<usize>, Range<usize>), String> {
    let (mut class, mut start) = (None, None);
    let (mut class_count, mut start_count) = (0, 0);
    let (mut offset, mut depth, mut body) = (0, 0usize, false);
    for line in source.split_inclusive('\n') {
        let clean = active(line);
        let trimmed = clean.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
        let lead = clean.len() - trimmed.len();
        if !body && GROUPING.iter().any(|t| clean.contains(t)) { return Err(UNSUPPORTED.into()); }
        if start.is_none() && INACTIVE.iter().any(|t| clean.contains(t)) { return Err(UNSUPPORTED.into()); }
        if clean.contains("\\begin{document}") {
            if trimmed.trim_end() != "\\begin{document}" || body || depth != 0 { return Err(UNSUPPORTED.into()); }
            body = true;
        }
        class_count += mentions(clean, "documentclass");
        start_count += mentions(clean, "ThesisStart");
        if trimmed.starts_with("\\documentclass[") {
            if body || depth != 0 || class.is_some() { return Err(UNSUPPORTED.into()); }
            let from = lead + "\\documentclass[".len();
            let to = from + clean[from..].find(']').ok_or(UNSUPPORTED)?;
            if clean[to..].trim_end() != "]{tulthesis}" { return Err(UNSUPPORTED.into()); }
            class = Some(offset + from..offset + to);
        }
        if trimmed.starts_with("\\ThesisStart{") {
            if !body || depth != 0 || start.is_some() { return Err(UNSUPPORTED.into()); }
            let arg = groups(clean, lead + "\\ThesisStart".len(), 1)?.remove(0);
            start = Some(offset + arg.start..offset + arg.end);
        }
        // The body after the declaration is the user's text; its braces are not this form's business.
        if start.is_none() { depth = depth_after(clean, depth)?; }
        offset += line.len();
    }
    if !body || class_count != 1 || start_count != 1 { return Err(UNSUPPORTED.into()); }
    Ok((class.ok_or(UNSUPPORTED)?, start.ok_or(UNSUPPORTED)?))
}

/// The front pages: generated by the class, or the PDF from IS/STAG in prilohy/.
fn assignment_path(value: &str) -> Option<&str> {
    let name = value.strip_prefix("prilohy/")?;
    let stem = name.strip_suffix(".pdf")?;
    (!stem.is_empty() && stem.len() <= 80 && !stem.starts_with('.') && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))).then_some(value)
}

struct Options { faculty: String, work_type: String, english: bool }

fn class_options(value: &str) -> Result<Options, String> {
    let (mut faculty, mut work_type, mut english) = (None, None, false);
    for option in value.split(',').map(str::trim) {
        match option {
            "BP" | "DP" if work_type.is_none() => work_type = Some(option),
            "EN" if !english => english = true,
            unit if UNITS.contains(&unit) && faculty.is_none() => faculty = Some(if unit == "FA" { "FUA" } else { unit }),
            _ => return Err(UNSUPPORTED.into()),
        }
    }
    Ok(Options { faculty: faculty.unwrap_or("TUL").into(), work_type: work_type.ok_or(UNSUPPORTED)?.into(), english })
}

fn validate(details: &ThesisDetails) -> Result<(), String> {
    crate::template_details::prepare("tul-thesis", ARCHIVE, &TemplateDetails::Thesis(details.clone())).map(|_| ())
}

struct Parsed { details: ThesisDetails, assignment: Option<String> }

fn read_sources(main: &str, data: &str) -> Result<Parsed, String> {
    let (class, start) = main_spans(main)?;
    let found = data_spans(data)?;
    let options = class_options(&main[class])?;
    let start = &main[start];
    let (declaration, assignment) = match start {
        "male" | "female" => (start.to_owned(), None),
        other => ("male".to_owned(), Some(assignment_path(other).ok_or(UNSUPPORTED)?.to_owned())),
    };
    let arg = |i: usize, j: usize| -> Result<String, String> {
        match &found[i] { Some(f) => decode(&data[f.args[j].clone()]), None => Ok(String::new()) }
    };
    let year = arg(5, 0)?;
    if year.len() != 4 || !year.bytes().all(|b| b.is_ascii_digit()) { return Err(UNSUPPORTED.into()); }
    let details = ThesisDetails {
        faculty: options.faculty, work_type: options.work_type,
        title: arg(0, 0)?, title_en: arg(0, 1)?, author: arg(1, 0)?, supervisor: arg(4, 0)?,
        year: year.parse().map_err(|_| UNSUPPORTED)?, declaration,
        programme_code: arg(2, 0)?, programme: arg(2, 1)?, programme_en: arg(2, 2)?,
        branch_code: arg(3, 0)?, branch: arg(3, 1)?, branch_en: arg(3, 2)?,
    };
    validate(&details)?;
    Ok(Parsed { details, assignment })
}

fn text(value: &str, label: &str, max: usize) -> Result<String, String> { plain(value, label, max).map(|s| tex_text(&s)) }

fn has_branch(d: &ThesisDetails) -> bool { [&d.branch_code, &d.branch, &d.branch_en].iter().any(|s| !s.trim().is_empty()) }

/// The TeX text of every udaje.tex argument, in `DATA_NAMES` order.
fn data_values(d: &ThesisDetails) -> Result<Vec<Vec<String>>, String> {
    validate(d)?;
    let branch = if has_branch(d) { vec![text(&d.branch_code, "Kód oboru", 80)?, text(&d.branch, "Název oboru", 200)?, text(&d.branch_en, "Anglický název oboru", 200)?] } else { Vec::new() };
    Ok(vec![
        vec![text(&d.title, "Název práce", 300)?, text(&d.title_en, "Anglický název práce", 300)?],
        vec![text(&d.author, "Autor", 200)?],
        vec![text(&d.programme_code, "Kód programu", 80)?, text(&d.programme, "Studijní program", 200)?, text(&d.programme_en, "Anglický název programu", 200)?],
        branch,
        vec![text(&d.supervisor, "Vedoucí práce", 200)?],
        vec![d.year.to_string()],
    ])
}

fn class_value(d: &ThesisDetails, english: bool) -> String {
    let mut options = Vec::new();
    match d.faculty.as_str() { "TUL" => {}, "FUA" => options.push("FA"), unit => options.push(unit) }
    options.push(&d.work_type);
    if english { options.push("EN"); }
    options.join(",")
}

fn patch_data(source: &str, details: &ThesisDetails) -> Result<String, String> {
    let old = data_values(&read_data_only(source)?)?;
    let new = data_values(details)?;
    let found = data_spans(source)?;
    // (offset, length, replacement), applied from the end so earlier offsets stay valid.
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    for (i, f) in found.iter().enumerate() {
        match (f, old[i].is_empty(), new[i].is_empty()) {
            (Some(f), false, false) => for (j, range) in f.args.iter().enumerate() {
                if old[i][j] != new[i][j] { edits.push((range.start, range.len(), new[i][j].clone())); }
            },
            // An empty \TULbranch{}{}{} gets its three arguments filled in place.
            (Some(f), true, false) => for (j, range) in f.args.iter().enumerate() { edits.push((range.start, range.len(), new[i][j].clone())); },
            // Clearing the branch removes its own line, as the creation wizard does; a comment on that line is never deleted.
            (Some(f), false, true) => {
                let line = &source[f.line.clone()];
                if active(line).len() != line.len() { return Err(UNSUPPORTED.into()); }
                edits.push((f.line.start, f.line.len(), String::new()));
            },
            (None, _, false) => {
                let programme = found[2].as_ref().ok_or(UNSUPPORTED)?;
                let eol = if source.contains("\r\n") { "\r\n" } else { "\n" };
                let newline = if source[programme.line.clone()].ends_with('\n') { "" } else { eol };
                let tail = if newline.is_empty() { eol } else { "" };
                let line = format!("{newline}\\TULbranch{{{}}}{{{}}}{{{}}}{tail}", new[i][0], new[i][1], new[i][2]);
                edits.push((programme.line.end, 0, line));
            },
            _ => {},
        }
    }
    edits.sort_by_key(|(at, _, _)| std::cmp::Reverse(*at));
    let mut output = source.to_owned();
    for (at, len, text) in edits { output.replace_range(at..at + len, &text); }
    Ok(output)
}

/// Reads udaje.tex with placeholder class values; only for comparing the old udaje.tex arguments.
fn read_data_only(data: &str) -> Result<ThesisDetails, String> {
    read_sources("\\documentclass[BP]{tulthesis}\n\\begin{document}\n\\ThesisStart{male}\n", data).map(|p| p.details)
}

fn patch_main(source: &str, details: &ThesisDetails, start: &str) -> Result<String, String> {
    let (class, start_range) = main_spans(source)?;
    let options = class_options(&source[class.clone()])?;
    let mut edits = Vec::new();
    let unchanged = options.faculty == details.faculty && options.work_type == details.work_type;
    if !unchanged { edits.push((class, class_value(details, options.english))); }
    if source[start_range.clone()] != *start { edits.push((start_range, start.to_owned())); }
    edits.sort_by_key(|(range, _)| std::cmp::Reverse(range.start));
    let mut output = source.to_owned();
    for (range, text) in edits { output.replace_range(range, &text); }
    Ok(output)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ThesisSnapshot {
    main: String,
    details: ThesisDetails,
    /// The IS/STAG PDF used for the front pages, when `\ThesisStart` names one.
    assignment: Option<String>,
    main_revision: String,
    data_revision: String,
}

/// What `\ThesisStart` should read after saving.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum FrontPages {
    /// Pages generated by the class, with `details.declaration`.
    Generated,
    /// Keep the PDF already named in main.tex.
    Existing { path: String },
    /// Copy a PDF chosen by the user into prilohy/ and use it.
    Import { source: String },
}

fn require_project(root: &str) -> Result<(), String> {
    let build = crate::workspace::project_build(std::path::Path::new(root))?.ok_or(UNSUPPORTED)?;
    if build.template != "tul-thesis" || build.main != MAIN { return Err(UNSUPPORTED.into()); }
    Ok(())
}

fn read_both(root: &str) -> Result<(String, String), String> {
    let main = std::fs::read_to_string(crate::resolve(root, MAIN)?).map_err(|e| e.to_string())?;
    let data = std::fs::read_to_string(crate::resolve(root, DATA)?).map_err(|e| e.to_string())?;
    Ok((main, data))
}

pub(crate) fn read_thesis_details(root: String) -> Result<ThesisSnapshot, String> {
    let _guard = crate::documents::WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    require_project(&root)?;
    let (main, data) = read_both(&root)?;
    let parsed = read_sources(&main, &data)?;
    Ok(ThesisSnapshot {
        main: MAIN.into(), details: parsed.details, assignment: parsed.assignment,
        main_revision: crate::documents::revision(main.as_bytes()), data_revision: crate::documents::revision(data.as_bytes()),
    })
}

/// A free `prilohy/zadani….pdf` name; an existing file is never replaced.
fn free_attachment(root: &str) -> Result<String, String> {
    for n in 1..100 {
        let rel = if n == 1 { format!("{ATTACHMENTS}/zadani.pdf") } else { format!("{ATTACHMENTS}/zadani-{n}.pdf") };
        if std::fs::symlink_metadata(crate::resolve(root, &rel)?).is_err() { return Ok(rel); }
    }
    Err("Ve složce prilohy je příliš mnoho souborů zadani-….pdf.".into())
}

fn read_pdf(source: &str) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let path = std::path::Path::new(source);
    if !path.is_absolute() { return Err("Vyberte soubor PDF se zadáním.".into()); }
    let meta = std::fs::metadata(path).map_err(|_| "Vybraný soubor PDF nejde přečíst.")?;
    if !meta.is_file() || meta.len() > PDF_LIMIT { return Err("Vyberte soubor PDF do 50 MB.".into()); }
    let mut bytes = Vec::new();
    std::fs::File::open(path).map_err(|e| e.to_string())?.take(PDF_LIMIT + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > PDF_LIMIT || !bytes.starts_with(b"%PDF-") { return Err("Vybraný soubor není PDF do 50 MB.".into()); }
    Ok(bytes)
}

fn write_new(root: &str, rel: &str, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let path = crate::resolve(root, rel)?;
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    // Check again after creating the folder: it must still be inside the project.
    let path = crate::resolve(root, rel)?;
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| { let _ = std::fs::remove_file(&path); e.to_string() })
}

#[tauri::command]
pub(crate) fn save_thesis_details(root: String, details: ThesisDetails, front: FrontPages, main_revision: String, data_revision: String) -> Result<Option<String>, String> {
    let _guard = crate::documents::WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    require_project(&root)?;
    let main_path = crate::resolve(&root, MAIN)?;
    let data_path = crate::resolve(&root, DATA)?;
    crate::documents::check_revision(&main_path, &main_revision)?;
    crate::documents::check_revision(&data_path, &data_revision)?;
    let (main, data) = read_both(&root)?;
    if crate::documents::revision(main.as_bytes()) != main_revision || crate::documents::revision(data.as_bytes()) != data_revision {
        return Err("FILE_CONFLICT: Údaje práce se během načítání změnily.".into());
    }
    let current = read_sources(&main, &data)?;
    validate(&details)?;
    let (start, pdf) = match &front {
        FrontPages::Generated => (details.declaration.clone(), None),
        FrontPages::Existing { path } => {
            if current.assignment.as_deref() != Some(path.as_str()) { return Err("FILE_CONFLICT: Odkaz na PDF zadání se mezitím změnil.".into()); }
            (path.clone(), None)
        },
        FrontPages::Import { source } => { let bytes = read_pdf(source)?; let rel = free_attachment(&root)?; (rel.clone(), Some((rel, bytes))) },
    };
    // Both new texts are computed before anything is written.
    let next_main = patch_main(&main, &details, &start)?;
    let next_data = patch_data(&data, &details)?;
    read_sources(&next_main, &next_data)?;
    crate::documents::check_revision(&main_path, &main_revision)?;
    crate::documents::check_revision(&data_path, &data_revision)?;
    let project = std::path::Path::new(&root).canonicalize().map_err(|e| e.to_string())?;
    let copied = match pdf { Some((rel, bytes)) => { write_new(&root, &rel, &bytes)?; Some(rel) }, None => None };
    let mut data_written = false;
    let result = (|| {
        // Both history versions first: a failed history never leaves one file written.
        let when = crate::now_secs();
        if next_data != data { crate::save_version(&project, DATA, &data, when, false)?; }
        if next_main != main { crate::save_version(&project, MAIN, &main, when, false)?; }
        if next_data != data {
            crate::write_file_checked_mode(&root, DATA, &next_data, Some(&data_revision), false)?;
            data_written = true;
        }
        if next_main != main { crate::write_file_checked_mode(&root, MAIN, &next_main, Some(&main_revision), false)?; }
        Ok::<_, String>(())
    })();
    if let Err(e) = result {
        // Main.tex never names a copy that failed to be used.
        if let Some(rel) = &copied {
            if std::fs::read_to_string(&main_path).map(|m| m == main).unwrap_or(false) {
                if let Ok(path) = crate::resolve(&root, rel) { let _ = std::fs::remove_file(path); }
            }
        }
        // udaje.tex goes back to what it was, unless someone else has changed it since.
        if data_written {
            let back = crate::write_file_checked_mode(&root, DATA, &data, Some(&crate::documents::revision(next_data.as_bytes())), false);
            if back.is_err() { return Err(format!("Soubor nastaveni/udaje.tex je uložený, main.tex ne: {e}")); }
        }
        return Err(e);
    }
    Ok(copied)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> ThesisDetails {
        match crate::template_details::example("tul-thesis") { TemplateDetails::Thesis(details) => details, _ => unreachable!() }
    }

    fn sources(details: &ThesisDetails) -> (String, String) {
        let mut files = crate::template_details::prepare("tul-thesis", ARCHIVE, &TemplateDetails::Thesis(details.clone())).unwrap();
        let data = files.remove(1).1;
        (files.remove(0).1, data)
    }

    #[test]
    fn round_trip_is_byte_identical_and_edits_only_arguments() {
        let mut d = example();
        d.branch_code = "B1".into(); d.branch = "Obor".into(); d.branch_en = "Field".into();
        let (main, data) = sources(&d);
        let parsed = read_sources(&main, &data).unwrap();
        assert_eq!(parsed.details, d);
        assert_eq!(patch_main(&main, &parsed.details, "female").unwrap(), main);
        assert_eq!(patch_data(&data, &parsed.details).unwrap(), data);
        let mut changed = d.clone();
        changed.title = "Nový název 50 % & {x}".into(); changed.year = 2027; changed.faculty = "FM".into(); changed.work_type = "BP".into();
        let next_data = patch_data(&data, &changed).unwrap();
        let next_main = patch_main(&main, &changed, "female").unwrap();
        assert_eq!(next_main, main.replace("\\documentclass[FA,DP]{tulthesis}", "\\documentclass[FM,BP]{tulthesis}"));
        assert_eq!(next_data, data.replace("\\TULtitle{Měření \\& modelování 50\\%}", "\\TULtitle{Nový název 50 \\% \\& \\{x\\}}").replace("\\TULyear{2026}", "\\TULyear{2027}"));
        assert_eq!(read_sources(&next_main, &next_data).unwrap().details, changed);
    }

    #[test]
    fn branch_line_is_added_and_removed_and_crlf_bom_survive() {
        let d = example();
        let (main, data) = sources(&d);
        let data = format!("\u{feff}{}", data.replace('\n', "\r\n"));
        let mut with = read_sources(&main, &data).unwrap().details;
        assert!(!has_branch(&with));
        with.branch_code = "B2".into(); with.branch = "Obor".into(); with.branch_en = "Field".into();
        let added = patch_data(&data, &with).unwrap();
        assert!(added.contains("\\TULprogramme{N0000}{Ukázkový program}{Example programme}\r\n\\TULbranch{B2}{Obor}{Field}\r\n"));
        assert!(added.starts_with('\u{feff}'));
        assert_eq!(read_sources(&main, &added).unwrap().details, with);
        let removed = patch_data(&added, &d).unwrap();
        assert_eq!(removed, data);
        with.branch = String::new();
        assert!(patch_data(&data, &with).is_err());
    }

    #[test]
    fn empty_branch_is_filled_in_place_and_commented_branch_line_is_kept() {
        let d = example();
        let (main, data) = sources(&d);
        let anchor = "\\TULsupervisor{";
        let empty = data.replacen(anchor, &format!("\\TULbranch{{}}{{}}{{}}\n{anchor}"), 1);
        let mut with = read_sources(&main, &empty).unwrap().details;
        with.branch_code = "B3".into(); with.branch = "Obor".into(); with.branch_en = "Field".into();
        assert_eq!(patch_data(&empty, &with).unwrap(), data.replacen(anchor, &format!("\\TULbranch{{B3}}{{Obor}}{{Field}}\n{anchor}"), 1));
        let commented = data.replacen(anchor, &format!("\\TULbranch{{B3}}{{Obor}}{{Field}} % z IS/STAG\n{anchor}"), 1);
        assert!(patch_data(&commented, &d).is_err());
        // Without a final new line in a CRLF file the inserted line uses CRLF too.
        let crlf = data.replace('\n', "\r\n");
        let last = crlf.find("\\TULprogramme").unwrap();
        let end = last + crlf[last..].find("\r\n").unwrap();
        let cut = crlf[..end].to_owned();
        let cut = cut.replace(&format!("{anchor}Zkušební vedoucí}}\r\n"), "").replace("\\TULyear{2026}\r\n", "");
        let source = format!("\\TULyear{{2026}}\r\n{anchor}Zkušební vedoucí}}\r\n{cut}");
        let added = patch_data(&source, &with).unwrap();
        assert!(added.ends_with("{Example programme}\r\n\\TULbranch{B3}{Obor}{Field}"), "{added:?}");
    }

    #[test]
    fn declarations_in_skipped_text_are_rejected() {
        let (main, data) = sources(&example());
        assert!(read_sources(&main.replace("\\ThesisStart{female}", "\\iffalse\n\\ThesisStart{female}\n\\fi"), &data).is_err());
        assert!(read_sources(&main, &format!("\\begin{{comment}}\n{data}\\end{{comment}}\n")).is_err());
    }

    #[test]
    fn front_pages_switch_between_generated_and_pdf() {
        let (main, data) = sources(&example());
        let pdf = patch_main(&main, &example(), "prilohy/zadani.pdf").unwrap();
        assert_eq!(pdf, main.replace("\\ThesisStart{female}", "\\ThesisStart{prilohy/zadani.pdf}"));
        assert_eq!(read_sources(&pdf, &data).unwrap().assignment.as_deref(), Some("prilohy/zadani.pdf"));
        assert_eq!(patch_main(&pdf, &example(), "female").unwrap(), main);
        for bad in ["prilohy/../x.pdf", "obrazky/x.pdf", "prilohy/x.png", "prilohy/a b.pdf", "prilohy/.pdf", "\\input{x}"] {
            assert!(read_sources(&main.replace("\\ThesisStart{female}", &format!("\\ThesisStart{{{bad}}}")), &data).is_err(), "{bad}");
        }
    }

    #[test]
    fn unknown_or_ambiguous_sources_are_rejected() {
        let (main, data) = sources(&example());
        for (m, d) in [
            (main.replace("[FA,DP]", "[FA,DP,twoside]"), data.clone()),
            (main.replace("[FA,DP]", "[FA,FM,DP]"), data.clone()),
            (main.replace("[FA,DP]", "[FA]"), data.clone()),
            (main.clone() + "\n\\renewcommand{\\ThesisStart}{x}", data.clone()),
            (main.replace("\\ThesisStart{female}", "{\\ThesisStart{female}}"), data.clone()),
            (format!("\\begingroup\n{main}"), data.clone()),
            (main.clone(), data.replace("\\TULauthor{", "\\TULauthor[x]{")),
            (main.clone(), data.replace("\\TULauthor{Zkušební autorka}", "\\TULauthor{\\textbf{X}}")),
            (main.clone(), data.clone() + "\\TULauthor{Druhý}\n"),
            (main.clone(), data.replace("\\TULyear{2026}", "\\TULyear{26}")),
            (main.clone(), data.replace("\\TULyear{2026}", "")),
            (main.clone(), data.replace("\\TULtitle{", "\\newcommand{\\x}{\n\\TULtitle{").replace("\\TULauthor{", "}\n\\TULauthor{")),
            (main.clone(), data.replace("\\TULsupervisor{Zkušební vedoucí}", "\\TULsupervisor{Zkušební vedoucí} \\relax")),
        ] { assert!(read_sources(&m, &d).is_err(), "{m}\n{d}"); }
        // English option and comments with declarations are kept as they are.
        let english = main.replace("[FA,DP]", "[FA,DP,EN]");
        let parsed = read_sources(&english, &format!("% \\TULauthor{{x}}\n{data}")).unwrap();
        let mut changed = parsed.details.clone(); changed.work_type = "BP".into();
        assert!(patch_main(&english, &changed, "female").unwrap().contains("\\documentclass[FA,BP,EN]{tulthesis}"));
    }

    fn fixture() -> (tempfile::TempDir, String) {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".tulwriter")).unwrap();
        std::fs::create_dir_all(dir.path().join("nastaveni")).unwrap();
        std::fs::write(dir.path().join(".tulwriter/project.json"), r#"{"main":"main.tex","engine":"xelatex","bibliography":"biber","template":"tul-thesis"}"#).unwrap();
        let (main, data) = sources(&example());
        std::fs::write(dir.path().join(MAIN), main).unwrap();
        std::fs::write(dir.path().join(DATA), data).unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        (dir, root)
    }

    #[test]
    fn saving_checks_revisions_keeps_history_and_copies_pdf() {
        let (dir, root) = fixture();
        let payload = serde_json::to_value(crate::document_metadata::read_document_details(root.clone()).unwrap()).unwrap();
        assert_eq!(payload["kind"], "thesis");
        assert_eq!(payload["snapshot"]["details"]["titleEn"], example().title_en);
        let original_main = std::fs::read(dir.path().join(MAIN)).unwrap();
        let original_data = std::fs::read(dir.path().join(DATA)).unwrap();
        let s = read_thesis_details(root.clone()).unwrap();
        save_thesis_details(root.clone(), s.details.clone(), FrontPages::Generated, s.main_revision.clone(), s.data_revision.clone()).unwrap();
        assert!(crate::history_ids(dir.path(), MAIN).is_empty() && crate::history_ids(dir.path(), DATA).is_empty());
        std::fs::write(dir.path().join(DATA), "external").unwrap();
        assert!(save_thesis_details(root.clone(), s.details.clone(), FrontPages::Generated, s.main_revision.clone(), s.data_revision.clone()).unwrap_err().starts_with("FILE_CONFLICT:"));
        assert_eq!(std::fs::read_to_string(dir.path().join(DATA)).unwrap(), "external");
        std::fs::write(dir.path().join(DATA), &original_data).unwrap();
        let pdf = dir.path().join("stag.pdf");
        std::fs::write(&pdf, b"%PDF-1.4 test").unwrap();
        std::fs::create_dir_all(dir.path().join("prilohy")).unwrap();
        std::fs::write(dir.path().join("prilohy/zadani.pdf"), b"user file").unwrap();
        let mut changed = s.details.clone(); changed.author = "Nová autorka".into();
        let copied = save_thesis_details(root.clone(), changed.clone(), FrontPages::Import { source: pdf.to_string_lossy().into() }, s.main_revision.clone(), s.data_revision.clone()).unwrap();
        assert_eq!(copied.as_deref(), Some("prilohy/zadani-2.pdf"));
        assert_eq!(std::fs::read(dir.path().join("prilohy/zadani.pdf")).unwrap(), b"user file");
        assert_eq!(std::fs::read(dir.path().join("prilohy/zadani-2.pdf")).unwrap(), b"%PDF-1.4 test");
        let now = read_thesis_details(root.clone()).unwrap();
        assert_eq!(now.details.author, "Nová autorka");
        assert_eq!(now.assignment.as_deref(), Some("prilohy/zadani-2.pdf"));
        assert!(crate::history_ids(dir.path(), MAIN).iter().any(|id| std::fs::read(crate::history_dir(dir.path(), MAIN).join(format!("{id}.txt"))).unwrap() == original_main));
        // Keeping the PDF while changing another field touches only udaje.tex.
        let mut kept = now.details.clone(); kept.supervisor = "Doc. Jiný".into();
        let main_before = std::fs::read(dir.path().join(MAIN)).unwrap();
        save_thesis_details(root.clone(), kept, FrontPages::Existing { path: "prilohy/zadani-2.pdf".into() }, now.main_revision.clone(), now.data_revision.clone()).unwrap();
        assert_eq!(std::fs::read(dir.path().join(MAIN)).unwrap(), main_before);
        let now = read_thesis_details(root.clone()).unwrap();
        std::fs::write(dir.path().join("fake.pdf"), b"not a pdf").unwrap();
        assert!(save_thesis_details(root.clone(), now.details.clone(), FrontPages::Import { source: dir.path().join("fake.pdf").to_string_lossy().into() }, now.main_revision.clone(), now.data_revision.clone()).is_err());
        assert!(save_thesis_details(root.clone(), now.details.clone(), FrontPages::Existing { path: "prilohy/zadani.pdf".into() }, now.main_revision.clone(), now.data_revision.clone()).is_err());
        save_thesis_details(root.clone(), s.details.clone(), FrontPages::Generated, now.main_revision, now.data_revision).unwrap();
        assert_eq!(std::fs::read(dir.path().join(MAIN)).unwrap(), original_main);
        assert_eq!(std::fs::read(dir.path().join(DATA)).unwrap(), original_data);
        assert!(dir.path().join("prilohy/zadani-2.pdf").exists());
    }
}
