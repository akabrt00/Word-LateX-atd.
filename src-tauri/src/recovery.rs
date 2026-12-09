//! RECOVERY-001: unsaved editor text kept outside the project, so a crash or a forced quit
//! loses at most the last moment of typing. Nothing here touches the user's own files.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

/// Larger buffers are not journaled: a draft must stay cheap to write on every pause.
const MAX_DRAFT: usize = 20 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Draft {
    pub root: String,
    pub rel: String,
    /// The disk revision the editor had when the text was typed.
    pub revision: String,
    /// Seconds since 1970.
    pub saved_at: u64,
    pub content: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DraftInfo {
    pub root: String,
    pub rel: String,
    pub saved_at: u64,
    pub chars: usize,
}

fn dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("recovery"))
}

fn file_for(dir: &Path, root: &str, rel: &str) -> PathBuf {
    let mut hash = Sha256::new();
    hash.update(root.as_bytes());
    hash.update([0u8]);
    hash.update(rel.as_bytes());
    let hex: String = hash.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect();
    dir.join(format!("{hex}.json"))
}

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

pub(crate) fn save_in(dir: &Path, root: &str, rel: &str, content: &str, revision: &str) -> Result<(), String> {
    if root.is_empty() || rel.is_empty() { return Err("Chybí projekt nebo soubor konceptu.".into()); }
    if content.len() > MAX_DRAFT { return Err("Text je pro koncept příliš velký.".into()); }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let draft = Draft { root: root.into(), rel: rel.into(), revision: revision.into(), saved_at: now(), content: content.into() };
    let json = serde_json::to_vec(&draft).map_err(|e| e.to_string())?;
    let target = file_for(dir, root, rel);
    let temp = target.with_extension("json.tmp");
    std::fs::write(&temp, json).map_err(|e| e.to_string())?;
    // Rename replaces the old draft in one step: a crash mid-write leaves the previous one whole.
    std::fs::rename(&temp, &target).map_err(|e| { let _ = std::fs::remove_file(&temp); e.to_string() })
}

pub(crate) fn load_in(dir: &Path, root: &str, rel: &str) -> Option<Draft> {
    let text = std::fs::read(file_for(dir, root, rel)).ok()?;
    let draft: Draft = serde_json::from_slice(&text).ok()?;
    // A hash collision or a hand-edited file must never put foreign text into this editor.
    (draft.root == root && draft.rel == rel).then_some(draft)
}

pub(crate) fn clear_in(dir: &Path, root: &str, rel: &str) -> Result<(), String> {
    match std::fs::remove_file(file_for(dir, root, rel)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub(crate) fn list_in(dir: &Path) -> Vec<DraftInfo> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut found: Vec<DraftInfo> = entries.flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice::<Draft>(&std::fs::read(e.path()).ok()?).ok())
        .map(|d| DraftInfo { chars: d.content.chars().count(), root: d.root, rel: d.rel, saved_at: d.saved_at })
        .collect();
    found.sort_by(|a, b| b.saved_at.cmp(&a.saved_at));
    found
}

#[tauri::command]
pub(crate) fn recovery_save(app: tauri::AppHandle, root: String, rel: String, content: String, revision: String) -> Result<(), String> {
    save_in(&dir(&app)?, &root, &rel, &content, &revision)
}

#[tauri::command]
pub(crate) fn recovery_load(app: tauri::AppHandle, root: String, rel: String) -> Result<Option<Draft>, String> {
    Ok(load_in(&dir(&app)?, &root, &rel))
}

#[tauri::command]
pub(crate) fn recovery_clear(app: tauri::AppHandle, root: String, rel: String) -> Result<(), String> {
    clear_in(&dir(&app)?, &root, &rel)
}

#[tauri::command]
pub(crate) fn recovery_list(app: tauri::AppHandle) -> Result<Vec<DraftInfo>, String> {
    Ok(list_in(&dir(&app)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tulwriter-recovery-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_draft_is_written_read_back_and_cleared() {
        let dir = temp("roundtrip");
        save_in(&dir, "C:/projekt", "kapitoly/uvod.tex", "Žluťoučký kůň\n", "r1").unwrap();
        let draft = load_in(&dir, "C:/projekt", "kapitoly/uvod.tex").unwrap();
        assert_eq!(draft.content, "Žluťoučký kůň\n");
        assert_eq!(draft.revision, "r1");
        assert!(draft.saved_at > 0);
        save_in(&dir, "C:/projekt", "kapitoly/uvod.tex", "druhá verze", "r1").unwrap();
        assert_eq!(load_in(&dir, "C:/projekt", "kapitoly/uvod.tex").unwrap().content, "druhá verze");
        assert!(!dir.join(file_for(&dir, "C:/projekt", "kapitoly/uvod.tex").with_extension("json.tmp")).exists());
        clear_in(&dir, "C:/projekt", "kapitoly/uvod.tex").unwrap();
        assert!(load_in(&dir, "C:/projekt", "kapitoly/uvod.tex").is_none());
        clear_in(&dir, "C:/projekt", "kapitoly/uvod.tex").unwrap(); // clearing twice is fine
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drafts_of_other_projects_or_files_stay_apart() {
        let dir = temp("apart");
        save_in(&dir, "C:/a", "main.tex", "A", "1").unwrap();
        save_in(&dir, "C:/b", "main.tex", "B", "1").unwrap();
        assert_eq!(load_in(&dir, "C:/a", "main.tex").unwrap().content, "A");
        assert_eq!(load_in(&dir, "C:/b", "main.tex").unwrap().content, "B");
        assert!(load_in(&dir, "C:/a", "jiny.tex").is_none());
        // A draft whose recorded project does not match its file name is ignored.
        std::fs::copy(file_for(&dir, "C:/a", "main.tex"), file_for(&dir, "C:/c", "main.tex")).unwrap();
        assert!(load_in(&dir, "C:/c", "main.tex").is_none());
        let list = list_in(&dir);
        assert_eq!(list.len(), 3);
        assert!(list.iter().any(|d| d.root == "C:/b" && d.chars == 1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_names_and_huge_texts_are_refused() {
        let dir = temp("refused");
        assert!(save_in(&dir, "", "main.tex", "x", "1").is_err());
        assert!(save_in(&dir, "C:/a", "", "x", "1").is_err());
        assert!(save_in(&dir, "C:/a", "main.tex", &"x".repeat(MAX_DRAFT + 1), "1").is_err());
        assert!(list_in(&dir.join("chybi")).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
