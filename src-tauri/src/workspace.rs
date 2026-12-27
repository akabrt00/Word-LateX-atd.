//! Machine-wide document location and offline starter projects.
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Write};
use std::path::{Component, Path, PathBuf};
use tauri::Manager;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceSettings {
    pub documents_dir: String,
    pub default_template: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectBuild {
    pub main: String,
    pub engine: String,
    pub bibliography: Option<String>,
    pub template: String,
}

struct Starter {
    id: &'static str,
    main: &'static str,
    engine: &'static str,
    bibliography: Option<&'static str>,
    archive: Option<&'static [u8]>,
}

const STARTERS: &[Starter] = &[
    Starter { id: "tul-semester", main: "semestralni-prace.tex", engine: "pdflatex", bibliography: Some("bibtex"), archive: Some(include_bytes!("../../resources/templates/semester-tul.zip")) },
    Starter { id: "tul-thesis", main: "main.tex", engine: "xelatex", bibliography: Some("biber"), archive: Some(include_bytes!("../../resources/templates/thesis-tul.zip")) },
    Starter { id: "tul-presentation", main: "main.tex", engine: "xelatex", bibliography: None, archive: Some(include_bytes!("../../resources/templates/presentation-tul.zip")) },
    Starter { id: "tul-poster", main: "main.tex", engine: "lualatex", bibliography: None, archive: Some(include_bytes!("../../resources/templates/poster-tul.zip")) },
    Starter { id: "blank", main: "main.tex", engine: "pdflatex", bibliography: None, archive: None },
];

pub(crate) fn validate_name(name: &str) -> Result<(), String> {
    let reserved = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    if name.is_empty() || name.chars().count() > 100 || name.trim() != name || name.ends_with('.')
        || name.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
        || ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"].contains(&reserved.as_str())
    { return Err("Použijte název do 100 znaků bez lomítek, koncové tečky a znaků <>:\"|?*.".into()); }
    Ok(())
}

fn validate_settings(settings: &WorkspaceSettings) -> Result<(), String> {
    if !Path::new(&settings.documents_dir).is_absolute() { return Err("Vyberte úplnou cestu ke složce dokumentů.".into()); }
    if !STARTERS.iter().any(|t| t.id == settings.default_template) { return Err("Neznámá výchozí šablona.".into()); }
    Ok(())
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("workspace.json"))
}

#[tauri::command]
pub(crate) fn read_workspace_settings(app: tauri::AppHandle) -> Result<WorkspaceSettings, String> {
    let path = settings_path(&app)?;
    match std::fs::read(&path) {
        Ok(bytes) => {
            let settings = serde_json::from_slice(&bytes).map_err(|e| format!("Nastavení pracovního prostoru: {e}"))?;
            validate_settings(&settings)?;
            Ok(settings)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(WorkspaceSettings {
            documents_dir: app.path().document_dir().map_err(|e| e.to_string())?.join("TUL Writer Hybrid Lab").to_string_lossy().into_owned(),
            default_template: "tul-semester".into(),
        }),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub(crate) fn write_workspace_settings(app: tauri::AppHandle, settings: WorkspaceSettings) -> Result<(), String> {
    validate_settings(&settings)?;
    let path = settings_path(&app)?;
    let parent = path.parent().ok_or("Chybí adresář nastavení")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn project_build(root: &Path) -> Result<Option<ProjectBuild>, String> {
    let path = root.join(".tulwriter/project.json");
    match std::fs::read(path) {
        Ok(bytes) => {
            let build: ProjectBuild = serde_json::from_slice(&bytes).map_err(|e| format!("Nastavení překladu: {e}"))?;
            if !["pdflatex", "xelatex", "lualatex"].contains(&build.engine.as_str())
                || build.bibliography.as_deref().is_some_and(|b| b != "bibtex" && b != "biber")
            { return Err("Nepodporovaný překladač nebo bibliografický nástroj.".into()); }
            crate::resolve(&root.to_string_lossy(), &build.main)?;
            Ok(Some(build))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn archive_path(name: &str) -> Result<PathBuf, String> {
    let path = Path::new(name);
    if name.contains('\\') || name.contains(':') || path.is_absolute()
        || path.components().any(|c| !matches!(c, Component::Normal(_)))
    { return Err(format!("Neplatná cesta v šabloně: {name}")); }
    Ok(path.to_owned())
}

fn unpack(bytes: &[u8], target: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if zip.len() > 5000 { return Err("Šablona obsahuje příliš mnoho souborů.".into()); }
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        let rel = archive_path(entry.name().map_err(|e| e.to_string())?.trim_end_matches('/'))?;
        if entry.unix_mode().is_some_and(|mode| mode & 0o170000 == 0o120000) { return Err("Odkazy v šablonách nejsou podporované.".into()); }
        total = total.checked_add(entry.size()).ok_or("Příliš velká šablona")?;
        if total > 256 * 1024 * 1024 { return Err("Příliš velká šablona.".into()); }
        let path = target.join(rel);
        if entry.is_dir() { std::fs::create_dir_all(&path).map_err(|e| e.to_string())?; continue; }
        std::fs::create_dir_all(path.parent().ok_or("Chybí adresář")?).map_err(|e| e.to_string())?;
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut file).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The main file of a blank document. WORD-TEMPL-001a: T1 fonts, Latin Modern and Czech babel (all in the bundled
/// TeX), so Czech letters are hyphenated and searchable in the PDF from the first compile; graphicx for the first picture.
const BLANK_MAIN: &str = "\\documentclass[a4paper,12pt]{article}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage[czech]{babel}\n\\usepackage{graphicx}\n\n\\begin{document}\nMůj nový dokument.\n\\end{document}\n";

#[cfg(test)]
pub(crate) fn create_starter(parent: &Path, name: &str, template_id: &str) -> Result<PathBuf, String> {
    create_starter_with_details(parent, name, template_id, None)
}

#[cfg(test)]
fn create_starter_with_details(parent: &Path, name: &str, template_id: &str, details: Option<&crate::semester::SemesterDetails>) -> Result<PathBuf, String> {
    create_starter_with_metadata(parent, name, template_id, details, None)
}

fn create_starter_with_metadata(parent: &Path, name: &str, template_id: &str, details: Option<&crate::semester::SemesterDetails>, template_details: Option<&crate::template_details::TemplateDetails>) -> Result<PathBuf, String> {
    validate_name(name)?;
    if !parent.is_absolute() { return Err("Složka dokumentů musí mít úplnou cestu.".into()); }
    let starter = STARTERS.iter().find(|t| t.id == template_id).ok_or("Neznámá šablona")?;
    // Validate and prepare before creating any directories or touching disk copies.
    if details.is_some() && template_details.is_some() { return Err("Zadejte údaje pouze pro jednu šablonu.".into()); }
    let personalized = if let Some(details) = details {
        if template_id != "tul-semester" { return Err("Průvodce údaji je zatím dostupný jen pro semestrální práci.".into()); }
        let mut archive = zip::ZipArchive::new(Cursor::new(starter.archive.ok_or("Chybí šablona")?)).map_err(|e| e.to_string())?;
        let mut original = String::new();
        use std::io::Read;
        archive.by_name(starter.main).map_err(|e| e.to_string())?.read_to_string(&mut original).map_err(|e| e.to_string())?;
        let source = details.render(&original)?;
        let mut style = String::new();
        archive.by_name("tul-semestralni.sty").map_err(|e| e.to_string())?.read_to_string(&mut style).map_err(|e| e.to_string())?;
        vec![(starter.main.into(), source), ("tul-semestralni.sty".into(), details.render_style(&style)?)]
    } else if let Some(details) = template_details {
        crate::template_details::prepare(template_id, starter.archive.ok_or("Prázdný dokument nemá průvodce údaji.")?, details)?
    } else { vec![] };
    std::fs::create_dir_all(parent).map_err(|e| format!("Nelze vytvořit složku dokumentů: {e}"))?;
    let parent = parent.canonicalize().map_err(|e| e.to_string())?;
    let target = parent.join(name);
    // Exclusive creation: an existing project is never opened or merged accidentally.
    std::fs::create_dir(&target).map_err(|e| format!("Nelze založit {name}. Složka už existuje nebo není zapisovatelná: {e}"))?;
    let result = (|| {
        if let Some(bytes) = starter.archive { unpack(bytes, &target)?; }
        else { std::fs::write(target.join("main.tex"), BLANK_MAIN).map_err(|e| e.to_string())?; }
        for (path, content) in personalized { std::fs::write(target.join(path), content).map_err(|e| e.to_string())?; }
        let build = ProjectBuild { main: starter.main.into(), engine: starter.engine.into(), bibliography: starter.bibliography.map(String::from), template: starter.id.into() };
        std::fs::create_dir(target.join(".tulwriter")).map_err(|e| e.to_string())?;
        std::fs::write(target.join(".tulwriter/project.json"), serde_json::to_vec_pretty(&build).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        Ok::<_, String>(())
    })();
    result.map_err(|e| format!("Vytvoření nebylo dokončeno. Částečný projekt zůstal v {}: {e}", target.display()))?;
    Ok(target)
}

#[tauri::command]
pub(crate) async fn create_template_project(app: tauri::AppHandle, name: String, template_id: String, semester_details: Option<crate::semester::SemesterDetails>, template_details: Option<crate::template_details::TemplateDetails>) -> Result<String, String> {
    if template_id == "tul-semester" && semester_details.is_none() { return Err("Vyplňte údaje semestrální práce v průvodci.".into()); }
    if ["tul-thesis", "tul-presentation", "tul-poster"].contains(&template_id.as_str()) && template_details.is_none() { return Err("Vyplňte údaje dokumentu ve druhém kroku průvodce.".into()); }
    let settings = read_workspace_settings(app.clone())?;
    tauri::async_runtime::spawn_blocking(move || create_starter_with_metadata(Path::new(&settings.documents_dir), &name, &template_id, semester_details.as_ref(), template_details.as_ref()).map(|p| {
        // A project this app has just made may be opened in Word mode, like a copy unpacked from a ZIP.
        tauri::Manager::state::<crate::hybrid_lab::LabRoot>(&app).remember(&p);
        let text = p.to_string_lossy();
        // Keep Windows' canonical long-path prefix out of recent-project labels.
        if cfg!(windows) {
            if let Some(unc) = text.strip_prefix("\\\\?\\UNC\\") { return format!("\\\\{unc}"); }
            if let Some(path) = text.strip_prefix("\\\\?\\") { return path.to_owned(); }
        }
        text.into_owned()
    }))
        .await.map_err(|e| e.to_string())?
}

/// persistence-02: a new file never replaces one that is there, whatever the spelling of its name.
#[tauri::command]
pub(crate) fn create_document(root: String, rel: String, content: String) -> Result<(), String> {
    let _guard = crate::documents::WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let path = crate::resolve(&root, &rel)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists { format!("Soubor {rel} už existuje.") } else { e.to_string() }
    })?;
    file.write_all(content.as_bytes()).map_err(|e| e.to_string())
}

/// persistence-03: the text an old version is about to replace stays in History, and later saves of the
/// same sitting cannot replace it (a `.keep` mark beside the version).
#[tauri::command]
pub(crate) fn history_checkpoint(root: String, rel: String, content: String) -> Result<(), String> {
    let _guard = crate::documents::WRITE_LOCK.lock().map_err(|e| e.to_string())?;
    let path = crate::resolve(&root, &rel)?;
    let root_dir = Path::new(&root).canonicalize().map_err(|e| e.to_string())?;
    // The editor joins lines with LF; versions of a CRLF file stay CRLF, so that equal texts compare equal.
    let disk = std::fs::read(&path).ok().and_then(|bytes| String::from_utf8(bytes).ok()).unwrap_or_default();
    let crlf = disk.contains("\r\n") && !disk.replace("\r\n", "").contains('\n') && !content.contains('\r');
    let content = if crlf { content.replace('\n', "\r\n") } else { content };
    crate::save_version(&root_dir, &rel, &content, crate::now_secs(), false)?;
    let id = crate::history_ids(&root_dir, &rel).last().copied().ok_or("Verze se neuložila.")?;
    std::fs::write(crate::history_dir(&root_dir, &rel).join(format!("{id}.keep")), "").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_file_never_replaces_an_existing_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        std::fs::create_dir(dir.path().join("kapitoly")).unwrap();
        std::fs::write(dir.path().join("uvod.tex"), "práce").unwrap();
        std::fs::write(dir.path().join("kapitoly/uvod.tex"), "kapitola").unwrap();
        let mut names = vec!["uvod.tex", "./uvod.tex", "kapitoly/./uvod.tex"];
        if cfg!(windows) { names.extend(["Uvod.tex", ".\\uvod.tex", "kapitoly\\uvod.tex", "KAPITOLY/UVOD.TEX"]); }
        for name in names {
            assert!(create_document(root.clone(), name.into(), String::new()).unwrap_err().contains("už existuje"), "{name}");
        }
        assert_eq!(std::fs::read_to_string(dir.path().join("uvod.tex")).unwrap(), "práce");
        assert_eq!(std::fs::read_to_string(dir.path().join("kapitoly/uvod.tex")).unwrap(), "kapitola");
        create_document(root.clone(), "nove/zaver.tex".into(), "Závěr".into()).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("nove/zaver.tex")).unwrap(), "Závěr");
        assert!(create_document(root, "../venku.tex".into(), String::new()).is_err());
    }

    #[test]
    fn a_file_that_is_not_utf8_is_never_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let old = b"@book{star\xf8, title={Ji\xf8\xed}}\n".to_vec();
        std::fs::write(dir.path().join("refs.bib"), &old).unwrap();
        assert!(crate::write_file(root.clone(), "refs.bib".into(), "@article{new}".into()).is_err());
        assert_eq!(std::fs::read(dir.path().join("refs.bib")).unwrap(), old);
        crate::write_file(root, "novy.bib".into(), "@article{new}".into()).unwrap();
    }

    #[test]
    fn the_text_replaced_by_an_old_version_stays_in_history() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let root_dir = dir.path().canonicalize().unwrap();
        let now = crate::now_secs();
        std::fs::write(dir.path().join("main.tex"), "DNES\r\n").unwrap();
        crate::save_version(&root_dir, "main.tex", "VČERA\r\n", now - 86_400, false).unwrap();
        crate::save_version(&root_dir, "main.tex", "DNES\r\n", now - 60, true).unwrap();
        history_checkpoint(root.clone(), "main.tex".into(), "DNES\nneuloženo\n".into()).unwrap();
        // the restored old text saved a minute later, in the same sitting
        crate::save_version(&root_dir, "main.tex", "VČERA\r\n", now + 60, true).unwrap();
        crate::save_version(&root_dir, "main.tex", "VČERA upraveno\r\n", now + 120, true).unwrap();
        let texts: Vec<String> = crate::history_ids(&root_dir, "main.tex").iter()
            .map(|id| crate::history_read(root.clone(), "main.tex".into(), *id).unwrap()).collect();
        assert_eq!(texts, ["VČERA\r\n", "DNES\r\n", "DNES\r\nneuloženo\r\n", "VČERA upraveno\r\n"]);
        // an unchanged text is marked, not copied
        history_checkpoint(root.clone(), "main.tex".into(), "VČERA upraveno\n".into()).unwrap();
        crate::save_version(&root_dir, "main.tex", "jiné\r\n", now + 180, true).unwrap();
        assert_eq!(crate::history_ids(&root_dir, "main.tex").len(), 5);
        assert!(history_checkpoint(root, "../venku.tex".into(), String::new()).is_err());
    }

    #[test]
    fn the_changes_since_a_version_of_a_crlf_file_show_only_what_changed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let root_dir = dir.path().canonicalize().unwrap();
        crate::save_version(&root_dir, "main.tex", "a\r\nb\r\nc\r\n", 1, false).unwrap();
        let diff = crate::history_diff(root, "main.tex".into(), 1, "a\nB\nc\n".into()).unwrap();
        assert_eq!(diff.lines().filter(|l| l.starts_with(['+', '-']) && !l.starts_with("+++") && !l.starts_with("---")).collect::<Vec<_>>(), ["-b", "+B"]);
    }

    #[test]
    fn new_projects_never_merge_or_escape_the_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("Documents");
        for name in ["", "..", "../outside", "x/y", "x\\y", "CON", "aux.txt", "name.", "name ", "x:y"] {
            assert!(create_starter(&parent, name, "blank").is_err(), "{name}");
        }
        assert!(!parent.exists());
        let project = create_starter(&parent, "Moje práce", "blank").unwrap();
        // WORD-TEMPL-001a: Czech letters, hyphenation and searchable text in the PDF from the first compile.
        let blank = std::fs::read_to_string(project.join("main.tex")).unwrap();
        assert!(blank.starts_with("\\documentclass[a4paper,12pt]{article}\n") && blank.contains("\\usepackage[czech]{babel}") && blank.contains("\\usepackage{graphicx}\n\n\\begin{document}") && blank.contains("Můj nový dokument."), "{blank}");
        std::fs::write(project.join("main.tex"), "user work").unwrap();
        assert!(create_starter(&parent, "Moje práce", "tul-semester").is_err());
        assert_eq!(std::fs::read_to_string(project.join("main.tex")).unwrap(), "user work");
        assert_eq!(project_build(&project).unwrap().unwrap().engine, "pdflatex");
        assert!(archive_path("../outside").is_err());
        assert!(archive_path("C:/outside").is_err());
    }

    #[test]
    fn all_bundled_tul_templates_are_complete_independent_copies() {
        let dir = tempfile::tempdir().unwrap();
        for starter in STARTERS.iter().filter(|t| t.archive.is_some()) {
            let project = create_starter(dir.path(), starter.id, starter.id).unwrap();
            assert!(project.join(starter.main).is_file());
            let build = project_build(&project).unwrap().unwrap();
            assert_eq!(build.engine, starter.engine);
            assert_eq!(build.bibliography.as_deref(), starter.bibliography);
            // Archive sources remain unchanged; every project is its own writable copy.
            let before = std::fs::read(project.join(starter.main)).unwrap();
            std::fs::write(project.join(starter.main), "edited by user").unwrap();
            let second = create_starter(dir.path(), &format!("{}-copy", starter.id), starter.id).unwrap();
            assert_eq!(std::fs::read(second.join(starter.main)).unwrap(), before);
        }
    }

    #[test]
    fn project_configuration_cannot_select_an_arbitrary_program() {
        let dir = tempfile::tempdir().unwrap();
        let project = create_starter(dir.path(), "settings", "blank").unwrap();
        let path = project.join(".tulwriter/project.json");
        for json in [
            r#"{"main":"main.tex","engine":"powershell","bibliography":null,"template":"blank"}"#,
            r#"{"main":"main.tex","engine":"pdflatex","bibliography":"cmd","template":"blank"}"#,
            r#"{"main":"../outside.tex","engine":"pdflatex","bibliography":null,"template":"blank"}"#,
        ] {
            std::fs::write(&path, json).unwrap();
            assert!(project_build(&project).is_err());
        }
    }

    #[test]
    fn invalid_details_create_nothing_and_existing_projects_are_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("Documents");
        let mut details = crate::semester::example_details(); details.authors.clear();
        assert!(create_starter_with_details(&parent, "invalid", "tul-semester", Some(&details)).is_err());
        assert!(!parent.exists());
        details = crate::semester::example_details();
        assert!(create_starter_with_details(&parent, "wrong template", "tul-thesis", Some(&details)).is_err());
        assert!(!parent.exists());
        let project = create_starter_with_details(&parent, "Moje práce", "tul-semester", Some(&details)).unwrap();
        assert!(std::fs::read_to_string(project.join("semestralni-prace.tex")).unwrap().contains("Zkušební autor"));
        std::fs::write(project.join("semestralni-prace.tex"), "user edits").unwrap();
        assert!(create_starter_with_details(&parent, "Moje práce", "tul-semester", Some(&details)).is_err());
        assert_eq!(std::fs::read_to_string(project.join("semestralni-prace.tex")).unwrap(), "user edits");
    }

    #[test]
    #[ignore = "Requires pdfLaTeX, BibTeX and semester template packages"]
    fn semester_wizard_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let project = create_starter_with_details(dir.path(), "Práce s údaji", "tul-semester", Some(&crate::semester::example_details())).unwrap();
        let result = crate::compile_blocking(&project.to_string_lossy(), "semestralni-prace.tex").unwrap();
        assert!(result.ok, "{}", result.log);
        assert!(std::fs::read(project.join(result.pdf.unwrap())).unwrap().starts_with(b"%PDF-"));
    }

    #[test]
    #[ignore = "Requires pdfLaTeX, BibTeX and semester template packages"]
    fn semester_group_wizard_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let mut details = crate::semester::example_details();
        details.title = "Společná semestrální práce".into();
        details.authors = vec!["Zkušební autorka Jana Novotná", "Zkušební autor Petr Dvořák", "Zkušební autorka Kateřina Procházková", "Zkušební autor Jiří Veselý", "Zkušební autorka Tereza Černá", "Zkušební autor Tomáš Svoboda"].into_iter().map(String::from).collect();
        let project = create_starter_with_details(dir.path(), "Skupinová práce", "tul-semester", Some(&details)).unwrap();
        let result = crate::compile_blocking(&project.to_string_lossy(), "semestralni-prace.tex").unwrap();
        assert!(result.ok, "{}", result.log);
        assert!(!result.log.contains("Overfull \\vbox"), "{}", result.log);
        assert!(std::fs::read(project.join(result.pdf.unwrap())).unwrap().starts_with(b"%PDF-"));
    }

    #[test]
    fn other_wizards_validate_before_creation_and_never_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("Documents");
        let mut invalid = crate::template_details::example("tul-presentation");
        if let crate::template_details::TemplateDetails::Presentation(ref mut d) = invalid { d.authors.clear(); }
        assert!(create_starter_with_metadata(&parent, "invalid", "tul-presentation", None, Some(&invalid)).is_err());
        assert!(!parent.exists());
        assert!(create_starter_with_metadata(&parent, "mismatch", "tul-poster", None, Some(&crate::template_details::example("tul-thesis"))).is_err());
        assert!(!parent.exists());
        for template in ["tul-thesis", "tul-presentation", "tul-poster"] {
            let details = crate::template_details::example(template);
            let project = create_starter_with_metadata(&parent, template, template, None, Some(&details)).unwrap();
            let main = project.join("main.tex");
            assert!(std::fs::read_to_string(&main).unwrap().contains(if template == "tul-poster" { "FUA" } else { "FA" }));
            std::fs::write(&main, "user work").unwrap();
            assert!(create_starter_with_metadata(&parent, template, template, None, Some(&details)).is_err());
            assert_eq!(std::fs::read_to_string(main).unwrap(), "user work");
        }
    }

    fn verify_other_wizard_pdf(template: &str) {
        let dir = tempfile::tempdir().unwrap();
        let project = create_starter_with_metadata(dir.path(), template, template, None, Some(&crate::template_details::example(template))).unwrap();
        let build = project_build(&project).unwrap().unwrap();
        let result = crate::compile_blocking(&project.to_string_lossy(), &build.main).unwrap();
        assert!(result.ok, "{}: {}", template, result.log);
        let pdf = project.join(result.pdf.unwrap());
        assert!(std::fs::read(&pdf).unwrap().starts_with(b"%PDF-"));
        assert_eq!(result.engine, build.engine);
        if template == "tul-presentation" {
            let output_path = project.join("rendered-date.txt");
            let extracted = std::process::Command::new("pdftotext").arg("-layout").arg(&pdf).arg(&output_path).output().expect("This integration requires pdftotext");
            assert!(extracted.status.success(), "{}", String::from_utf8_lossy(&extracted.stderr));
            let text = std::fs::read_to_string(output_path).unwrap();
            assert!(text.contains("6. listopadu 2026"), "The class must actually display the selected date: {text}");
            assert!(text.contains("Zkušební autorka"));
        }
    }

    #[test]
    #[ignore = "Requires XeLaTeX, Biber and thesis packages"]
    fn other_wizard_pdf_thesis() { verify_other_wizard_pdf("tul-thesis"); }
    #[test]
    #[ignore = "Requires XeLaTeX, pdftotext and presentation packages"]
    fn other_wizard_pdf_presentation() { verify_other_wizard_pdf("tul-presentation"); }
    #[test]
    #[ignore = "Requires LuaLaTeX and poster packages"]
    fn other_wizard_pdf_poster() { verify_other_wizard_pdf("tul-poster"); }

    fn verify_pdf(template: &str) {
        let dir = tempfile::tempdir().unwrap();
        let project = create_starter(dir.path(), template, template).unwrap();
        let build = project_build(&project).unwrap().unwrap();
        let result = crate::compile_blocking(&project.to_string_lossy(), &build.main).unwrap();
        assert!(result.ok, "{}: {}", template, result.log);
        let pdf = std::fs::read(project.join(result.pdf.unwrap())).unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        assert_eq!(result.engine, build.engine);
    }

    #[test]
    #[ignore = "Requires installed TeX engines and template packages"]
    fn template_pdf_semester() { verify_pdf("tul-semester"); }
    #[test]
    #[ignore = "Requires installed TeX engines and template packages"]
    fn template_pdf_thesis() { verify_pdf("tul-thesis"); }
    #[test]
    #[ignore = "Requires installed TeX engines and template packages"]
    fn template_pdf_presentation() { verify_pdf("tul-presentation"); }
    #[test]
    #[ignore = "Requires installed TeX engines and template packages"]
    fn template_pdf_poster() { verify_pdf("tul-poster"); }
}

