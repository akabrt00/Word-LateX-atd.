//! What the user has allowed (or an import has marked) for one project on this computer. Kept in the app's own settings
//! folder: a project that could say "trust me" about itself would not need to ask.
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// The answers this run of the app knows, for code that has no access to the app itself.
static KNOWN: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// `what` is the very thing being allowed, so a changed one is asked about again. The time the folder was made is part of
/// the key: another project put to the same place later is not the one that was allowed.
pub(crate) fn key(kind: &str, root: &Path, what: &[u8]) -> String {
    let made = std::fs::metadata(root).and_then(|m| m.created()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
    let mut hash = Sha256::new();
    for part in [kind.as_bytes(), root.to_string_lossy().as_bytes(), &made.to_le_bytes()] {
        hash.update(part);
        hash.update([0]);
    }
    hash.update(what);
    format!("{kind}:{:x}", hash.finalize())
}

pub(crate) fn known(key: &str) -> bool {
    KNOWN.lock().is_ok_and(|k| k.contains(key))
}

fn file(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join("trusted-projects.json"))
}

fn load(file: &Path) -> BTreeSet<String> {
    std::fs::read(file).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or_default()
}

fn change(file: &Path, change: impl FnOnce(&mut BTreeSet<String>)) {
    // One writer at a time; a file that cannot be written only means the question comes again.
    let _turn = KNOWN.lock();
    let old = load(file);
    let mut new = old.clone();
    change(&mut new);
    if new == old { return; }
    if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(data) = serde_json::to_vec_pretty(&new) { let _ = std::fs::write(file, data); }
}

pub(crate) fn saved(app: &tauri::AppHandle, key: &str) -> bool {
    file(app).is_some_and(|f| load(&f).contains(key))
}

pub(crate) fn add(app: &tauri::AppHandle, key: &str) {
    if let Ok(mut known) = KNOWN.lock() { known.insert(key.to_string()); }
    if let Some(file) = file(app) { change(&file, |k| { k.insert(key.to_string()); }); }
}

pub(crate) fn forget(app: &tauri::AppHandle, key: &str) {
    if let Ok(mut known) = KNOWN.lock() { known.remove(key); }
    if let Some(file) = file(app) { change(&file, |k| { k.remove(key); }); }
}

/// True when it was allowed before or the user allows it now. Without a question only the earlier answer counts.
/// Must not be called on the main thread: it waits for the answer.
pub(crate) fn ask(app: &tauri::AppHandle, key: &str, question: Option<&str>) -> bool {
    if known(key) { return true; }
    let yes = saved(app, key) || question.is_some_and(|text| app.dialog().message(text).title("TUL Writer").kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Pokračovat".into(), "Zrušit".into())).blocking_show());
    if yes { add(app, key); }
    yes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_belongs_to_one_project_and_one_thing() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        for d in [&a, &b] { std::fs::create_dir(d).unwrap(); }
        let first = key("git", &a, b"hooks/pre-commit");
        assert_eq!(first, key("git", &a, b"hooks/pre-commit"));
        for other in [key("git", &b, b"hooks/pre-commit"), key("git", &a, b"hooks/pre-push"), key("lualatex", &a, b"hooks/pre-commit")] { assert_ne!(first, other); }
        let list = dir.path().join("nastaveni/trusted.json");
        assert!(load(&list).is_empty());
        change(&list, |k| { k.insert(first.clone()); });
        assert!(load(&list).contains(&first));
        change(&list, |k| { k.remove(&first); });
        assert!(load(&list).is_empty() && !known(&first));
    }
}
