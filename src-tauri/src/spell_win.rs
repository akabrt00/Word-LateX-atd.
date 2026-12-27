//! WORD-SPELL-001: spell check on Windows through the system's own checker (ISpellChecker, Windows 8 and later).
//! A minimal hand-written COM binding, std only: no crate, nothing to install. Czech (cs-CZ) is the language of the
//! text; American English (en-US) is a second opinion, so an English term in a Czech sentence is not marked.
//!
//! All COM objects live on one worker thread of their own, which initialises COM for itself. Callers send a job and
//! wait for the answer with a time limit. Anything missing or failing (no Czech dictionary, a COM error, a hung
//! checker) gives "unavailable", never a panic: no callback goes from Windows into Rust, so no unwinding can cross FFI.
//!
//! The checker's own `Add` (the user's Windows dictionary, shared by every program) is never called. The student's
//! words go to a small file of this Lab (`learn`), written only when the student asks for it.
use std::collections::BTreeSet;
use std::ffi::c_void;
use std::io::Write;
use std::marker::PhantomData;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::ptr::{null_mut, NonNull};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::Duration;

/// Words in one call of the checker: much faster than one by one (110 ms for 1178 words, measured), still short.
const BATCH: usize = 200;
/// The most words one request may carry; the editor sends batches of 200.
const MAX_WORDS: usize = 5000;
const MAX_WORD: usize = 64;
const MAX_SUGGESTIONS: usize = 20;
/// The first call loads the dictionary; later ones take milliseconds.
const WAIT: Duration = Duration::from_secs(20);

// ---------- the COM binding ----------

type HResult = i32;
type This = *mut c_void;
const S_OK: HResult = 0;
const COINIT_MULTITHREADED: u32 = 0;
const CLSCTX_INPROC_SERVER: u32 = 1;
/// CORRECTIVE_ACTION_DELETE: a repeated word ("je je"). Batches are words in a row, so this is never a spelling error.
const ACTION_DELETE: i32 = 3;

#[repr(C)]
struct Guid(u32, u16, u16, [u8; 8]);
const CLSID_SPELL_CHECKER_FACTORY: Guid = Guid(0x7AB3_6653, 0x1796, 0x484B, [0xBD, 0xFA, 0xE7, 0x4F, 0x1D, 0xB7, 0xC1, 0xDC]);
const IID_ISPELL_CHECKER_FACTORY: Guid = Guid(0x8E01_8A9D, 0x2415, 0x4677, [0xBF, 0x08, 0x79, 0x4E, 0xA6, 0x1F, 0x94, 0xBB]);

#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, coinit: u32) -> HResult;
    fn CoUninitialize();
    fn CoCreateInstance(clsid: *const Guid, outer: *mut c_void, context: u32, iid: *const Guid, out: *mut This) -> HResult;
    fn CoTaskMemFree(memory: *mut c_void);
}

// The vtables, in the order of spellcheck.h and objidl.h. Only the slots used here are typed; a struct may stop after
// the last slot it needs, because it is only ever read through a pointer to the real, longer table. Untyped and unread
// slots are there for the layout only.
#[repr(C)]
#[allow(dead_code)]
struct UnknownVtbl {
    query_interface: unsafe extern "system" fn(This, *const Guid, *mut This) -> HResult,
    add_ref: unsafe extern "system" fn(This) -> u32,
    release: unsafe extern "system" fn(This) -> u32,
}
#[repr(C)]
#[allow(dead_code)]
struct FactoryVtbl {
    unknown: UnknownVtbl,
    supported_languages: *const c_void,
    is_supported: unsafe extern "system" fn(This, *const u16, *mut i32) -> HResult,
    create_spell_checker: unsafe extern "system" fn(This, *const u16, *mut This) -> HResult,
}
#[repr(C)]
#[allow(dead_code)]
struct CheckerVtbl {
    unknown: UnknownVtbl,
    language_tag: *const c_void,
    check: unsafe extern "system" fn(This, *const u16, *mut This) -> HResult,
    suggest: unsafe extern "system" fn(This, *const u16, *mut This) -> HResult,
    // Add (the user's Windows dictionary), Ignore and the rest follow; deliberately not declared.
}
#[repr(C)]
struct ErrorsVtbl {
    unknown: UnknownVtbl,
    next: unsafe extern "system" fn(This, *mut This) -> HResult,
}
#[repr(C)]
struct ErrorVtbl {
    unknown: UnknownVtbl,
    start_index: unsafe extern "system" fn(This, *mut u32) -> HResult,
    length: unsafe extern "system" fn(This, *mut u32) -> HResult,
    corrective_action: unsafe extern "system" fn(This, *mut i32) -> HResult,
}
#[repr(C)]
struct StringsVtbl {
    unknown: UnknownVtbl,
    next: unsafe extern "system" fn(This, u32, *mut *mut u16, *mut u32) -> HResult,
}

/// One owned reference to a COM interface whose vtable starts like `V`; released when dropped. Not `Send`: it never
/// leaves the worker thread.
struct Com<V> {
    ptr: NonNull<c_void>,
    _vtbl: PhantomData<*const V>,
}
impl<V> Com<V> {
    /// SAFETY: `ptr` is null or an interface pointer with a vtable laid out like `V`, and the caller owns one reference.
    unsafe fn from_raw(ptr: This) -> Option<Self> {
        NonNull::new(ptr).map(|ptr| Com { ptr, _vtbl: PhantomData })
    }
    fn this(&self) -> This {
        self.ptr.as_ptr()
    }
    fn vtbl(&self) -> &V {
        // SAFETY: a COM object starts with a pointer to its vtable, which outlives the object; `from_raw` vouched for
        // the layout. The reference does not outlive `self`, which holds the object alive.
        unsafe { &**(self.ptr.as_ptr() as *const *const V) }
    }
}
impl<V> Drop for Com<V> {
    fn drop(&mut self) {
        // SAFETY: every COM vtable begins with IUnknown; this gives back the one reference we own, exactly once.
        unsafe {
            let unknown = &**(self.ptr.as_ptr() as *const *const UnknownVtbl);
            (unknown.release)(self.this());
        }
    }
}

/// A NUL-terminated UTF-16 copy for a LPCWSTR argument.
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// Copies and frees a string the checker allocated with CoTaskMemAlloc.
/// SAFETY: `p` is null or a NUL-terminated UTF-16 string from CoTaskMemAlloc that nobody else frees.
unsafe fn take_string(p: *mut u16) -> Option<String> {
    if p.is_null() {
        return None;
    }
    let mut len = 0;
    while len < 1024 && *p.add(len) != 0 {
        len += 1;
    }
    let text = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
    CoTaskMemFree(p as *mut c_void);
    Some(text)
}

struct Factory(Com<FactoryVtbl>);
impl Factory {
    /// Needs COM initialised on this thread (the worker does it).
    fn new() -> Option<Self> {
        let mut out: This = null_mut();
        // SAFETY: both GUIDs are valid constants and `out` is a writable pointer slot.
        let hr = unsafe { CoCreateInstance(&CLSID_SPELL_CHECKER_FACTORY, null_mut(), CLSCTX_INPROC_SERVER, &IID_ISPELL_CHECKER_FACTORY, &mut out) };
        if hr < 0 {
            return None;
        }
        // SAFETY: on success `out` is an ISpellCheckerFactory with a reference for us.
        unsafe { Com::from_raw(out) }.map(Factory)
    }

    /// The checker of one language, or None when Windows has no dictionary for it.
    fn checker(&self, tag: &str) -> Option<Checker> {
        let tag = wide(tag);
        let mut supported = 0i32;
        // SAFETY: `tag` is NUL-terminated and lives across the call; `supported` is a writable BOOL.
        let hr = unsafe { (self.0.vtbl().is_supported)(self.0.this(), tag.as_ptr(), &mut supported) };
        if hr < 0 || supported == 0 {
            return None;
        }
        let mut out: This = null_mut();
        // SAFETY: as above; `out` is a writable pointer slot.
        let hr = unsafe { (self.0.vtbl().create_spell_checker)(self.0.this(), tag.as_ptr(), &mut out) };
        if hr < 0 {
            return None;
        }
        // SAFETY: on success `out` is an ISpellChecker with a reference for us.
        unsafe { Com::from_raw(out) }.map(Checker)
    }
}

/// One error the checker found: where it starts in UTF-16 units and what it suggests doing.
struct Found {
    start: u32,
    action: i32,
}

struct Checker(Com<CheckerVtbl>);
impl Checker {
    fn errors(&self, text: &str) -> Option<Vec<Found>> {
        let text = wide(text);
        let mut list: This = null_mut();
        // SAFETY: `text` is NUL-terminated and lives across the call; `list` is a writable pointer slot.
        let hr = unsafe { (self.0.vtbl().check)(self.0.this(), text.as_ptr(), &mut list) };
        if hr < 0 {
            return None;
        }
        // SAFETY: on success `list` is an IEnumSpellingError with a reference for us.
        let list = unsafe { Com::<ErrorsVtbl>::from_raw(list) }?;
        let mut found = Vec::new();
        // At most one error per character: a bound against an enumerator that never ends.
        while found.len() < text.len() {
            let mut item: This = null_mut();
            // SAFETY: `item` is a writable pointer slot.
            let hr = unsafe { (list.vtbl().next)(list.this(), &mut item) };
            if hr < 0 {
                return None;
            }
            if hr != S_OK {
                break; // S_FALSE: no more errors
            }
            // SAFETY: with S_OK `item` is an ISpellingError with a reference for us.
            let Some(item) = (unsafe { Com::<ErrorVtbl>::from_raw(item) }) else { break };
            let (mut start, mut length, mut action) = (0u32, 0u32, 0i32);
            // SAFETY: three getters writing to local variables of the declared types.
            let ok = unsafe {
                (item.vtbl().start_index)(item.this(), &mut start) >= 0
                    && (item.vtbl().length)(item.this(), &mut length) >= 0
                    && (item.vtbl().corrective_action)(item.this(), &mut action) >= 0
            };
            if !ok {
                return None;
            }
            found.push(Found { start, action });
        }
        Some(found)
    }

    fn suggest(&self, word: &str) -> Option<Vec<String>> {
        let word = wide(word);
        let mut list: This = null_mut();
        // SAFETY: `word` is NUL-terminated and lives across the call; `list` is a writable pointer slot.
        let hr = unsafe { (self.0.vtbl().suggest)(self.0.this(), word.as_ptr(), &mut list) };
        if hr < 0 {
            return None;
        }
        // SAFETY: on success `list` is null or an IEnumString with a reference for us.
        let Some(list) = (unsafe { Com::<StringsVtbl>::from_raw(list) }) else { return Some(Vec::new()) };
        let mut out = Vec::new();
        while out.len() < MAX_SUGGESTIONS {
            let (mut item, mut fetched): (*mut u16, u32) = (null_mut(), 0);
            // SAFETY: asks for one string into one writable slot, and for the count into a local.
            let hr = unsafe { (list.vtbl().next)(list.this(), 1, &mut item, &mut fetched) };
            if hr < 0 || fetched == 0 {
                break;
            }
            // SAFETY: the enumerator handed over one CoTaskMemAlloc string; it is ours to free.
            if let Some(text) = unsafe { take_string(item) } {
                out.push(text);
            }
            if hr != S_OK {
                break;
            }
        }
        Some(out)
    }
}

// ---------- batches ----------

/// The words of one batch joined by spaces, and where each word is in UTF-16 units (what the checker counts in).
fn joined(words: &[String]) -> (String, Vec<(u32, u32)>) {
    let (mut text, mut spans, mut at) = (String::new(), Vec::with_capacity(words.len()), 0u32);
    for word in words {
        if !text.is_empty() {
            text.push(' ');
            at += 1;
        }
        let len = word.encode_utf16().count() as u32;
        text.push_str(word);
        spans.push((at, at + len));
        at += len;
    }
    (text, spans)
}

/// The word an error starting at `at` belongs to.
fn word_at(spans: &[(u32, u32)], at: u32) -> Option<usize> {
    let i = spans.partition_point(|&(_, end)| end <= at);
    spans.get(i).filter(|&&(start, _)| start <= at).map(|_| i)
}

/// Which of `words` the checker calls misspelled.
fn flag(checker: &Checker, words: &[String]) -> Option<Vec<bool>> {
    let mut bad = vec![false; words.len()];
    for (n, batch) in words.chunks(BATCH).enumerate() {
        let (text, spans) = joined(batch);
        for found in checker.errors(&text)? {
            if found.action == ACTION_DELETE {
                continue;
            }
            if let Some(i) = word_at(&spans, found.start) {
                bad[n * BATCH + i] = true;
            }
        }
    }
    Some(bad)
}

// ---------- the worker thread ----------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    Czech,
    English,
}
impl Lang {
    /// "en" or "en-…" is English; anything else, or nothing, is Czech.
    pub fn of(tag: Option<&str>) -> Lang {
        match tag.map(str::to_ascii_lowercase) {
            Some(t) if t == "en" || t.starts_with("en-") => Lang::English,
            _ => Lang::Czech,
        }
    }
    fn tag(self) -> &'static str {
        match self {
            Lang::Czech => "cs-CZ",
            Lang::English => "en-US",
        }
    }
}

enum Slot {
    Untried,
    Missing,
    Ready(Checker),
}
struct Spellers {
    com: bool,
    factory: Option<Option<Factory>>,
    cs: Slot,
    en: Slot,
}
impl Spellers {
    fn get(&mut self, lang: Lang) -> Option<&Checker> {
        if !self.com {
            return None;
        }
        let factory = self.factory.get_or_insert_with(Factory::new);
        let slot = match lang {
            Lang::Czech => &mut self.cs,
            Lang::English => &mut self.en,
        };
        if let Slot::Untried = slot {
            *slot = match factory.as_ref().and_then(|f| f.checker(lang.tag())) {
                Some(checker) => Slot::Ready(checker),
                None => Slot::Missing,
            };
        }
        match slot {
            Slot::Ready(checker) => Some(checker),
            _ => None,
        }
    }

    /// The misspelled words. Czech asks English about what Czech does not know.
    fn misspelled(&mut self, words: &[String], lang: Lang) -> Option<Vec<String>> {
        let bad = flag(self.get(lang)?, words)?;
        let mut wrong: Vec<String> = words.iter().zip(bad).filter(|(_, bad)| *bad).map(|(w, _)| w.clone()).collect();
        if lang == Lang::Czech && !wrong.is_empty() {
            if let Some(flags) = self.get(Lang::English).and_then(|en| flag(en, &wrong)) {
                wrong = wrong.into_iter().zip(flags).filter(|(_, bad)| *bad).map(|(w, _)| w).collect();
            }
        }
        Some(wrong)
    }
}

enum Job {
    Available(Lang, Sender<bool>),
    Check(Vec<String>, Lang, Sender<Option<Vec<String>>>),
    Suggest(String, Lang, Sender<Option<Vec<String>>>),
}

fn run(spellers: &mut Spellers, job: Job) {
    // A reply nobody waits for any more (time limit passed) is simply dropped.
    match job {
        Job::Available(lang, reply) => drop(reply.send(spellers.get(lang).is_some())),
        Job::Check(words, lang, reply) => drop(reply.send(spellers.misspelled(&words, lang))),
        Job::Suggest(word, lang, reply) => drop(reply.send(spellers.get(lang).and_then(|c| c.suggest(&word)))),
    }
}

fn worker(jobs: Receiver<Job>) {
    // SAFETY: the first call on this new thread; balanced by CoUninitialize below when it succeeded.
    let init = unsafe { CoInitializeEx(null_mut(), COINIT_MULTITHREADED) };
    let mut spellers = Spellers { com: init >= 0, factory: None, cs: Slot::Untried, en: Slot::Untried };
    for job in jobs {
        // A bug here must not end the thread; the caller of that job hears "unavailable" when its reply is dropped.
        let _ = catch_unwind(AssertUnwindSafe(|| run(&mut spellers, job)));
    }
    drop(spellers); // every COM object is released before COM is shut down
    if init >= 0 {
        // SAFETY: pairs with the successful CoInitializeEx above, on the same thread.
        unsafe { CoUninitialize() };
    }
}

static WORKER: Mutex<Option<Sender<Job>>> = Mutex::new(None);

/// Sends a job to the worker (started on first use, again if it ended) and waits for the answer.
fn ask<T>(job: impl FnOnce(Sender<T>) -> Job) -> Option<T> {
    let (reply, answer) = channel();
    {
        let mut slot = WORKER.lock().ok()?;
        if slot.is_none() {
            let (send, jobs) = channel();
            std::thread::Builder::new().name("spell-check".into()).spawn(move || worker(jobs)).ok()?;
            *slot = Some(send);
        }
        if slot.as_ref()?.send(job(reply)).is_err() {
            *slot = None;
            return None;
        }
    }
    answer.recv_timeout(WAIT).ok()
}

// ---------- the student's words ----------

/// "Ignorovat": until the program is closed.
static IGNORED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// The Lab file of the student's own words and what it holds.
static OWN: Mutex<Option<(PathBuf, BTreeSet<String>)>> = Mutex::new(None);

/// A word that can be asked about: one short word, no spaces or control characters.
fn askable(word: &str) -> bool {
    !word.is_empty() && word.chars().count() <= MAX_WORD && !word.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// A word that can go into the student's dictionary: letters (with accents), digits, an apostrophe or a hyphen.
fn learnable(word: &str) -> bool {
    askable(word)
        && word.chars().any(char::is_alphabetic)
        && word.chars().all(|c| c.is_alphanumeric() || matches!(c, '\'' | '’' | '-' | '\u{0300}'..='\u{036f}'))
}

fn load_words(file: &Path) -> BTreeSet<String> {
    let text = std::fs::read_to_string(file).unwrap_or_default();
    text.trim_start_matches('\u{feff}').lines().map(str::trim).filter(|w| !w.starts_with('#') && learnable(w)).map(str::to_string).collect()
}

/// Adds one line to the file, making it (and its folder) when needed.
fn append_word(file: &Path, word: &str) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let ends_open = std::fs::read(file).ok().is_some_and(|d| !d.is_empty() && !d.ends_with(b"\n"));
    let mut out = std::fs::OpenOptions::new().create(true).append(true).open(file)?;
    out.write_all(format!("{}{word}\n", if ends_open { "\n" } else { "" }).as_bytes())
}

/// The cached words of `file`, read again when another file is asked about.
fn with_own<T>(file: &Path, then: impl FnOnce(&mut BTreeSet<String>) -> T) -> Option<T> {
    let mut own = OWN.lock().ok()?;
    if own.as_ref().map_or(true, |(path, _)| path != file) {
        *own = Some((file.to_path_buf(), load_words(file)));
    }
    own.as_mut().map(|(_, words)| then(words))
}

/// Accepted as written, or written with a small first letter (a learned word at the start of a sentence).
fn accepted(words: &BTreeSet<String>, word: &str) -> bool {
    if words.contains(word) {
        return true;
    }
    let mut chars = word.chars();
    chars.next().is_some_and(|first| words.contains(&(first.to_lowercase().collect::<String>() + chars.as_str())))
}

// ---------- what lib.rs calls (blocking; run off the UI thread) ----------

/// True when Windows has a dictionary for the language and the checker answers.
pub fn available(lang: Lang) -> bool {
    ask(|reply| Job::Available(lang, reply)).unwrap_or(false)
}

/// The misspelled ones of `words`, each once. Words the student ignored or added count as correct. An error when the
/// checker cannot answer, so the caller does not take the words for correct.
pub fn misspelled(words: Vec<String>, lang: Lang, own: Option<&Path>) -> Result<Vec<String>, String> {
    let mut good = IGNORED.lock().map(|i| i.clone()).unwrap_or_default();
    if let Some(file) = own {
        with_own(file, |words| good.extend(words.iter().cloned()));
    }
    let mut seen = BTreeSet::new();
    let words: Vec<String> = words.into_iter().filter(|w| askable(w) && !accepted(&good, w) && seen.insert(w.clone())).collect();
    if words.len() > MAX_WORDS {
        return Err("Příliš mnoho slov najednou.".into());
    }
    if words.is_empty() {
        return Ok(Vec::new());
    }
    ask(|reply| Job::Check(words, lang, reply)).flatten().ok_or_else(|| "Kontrola pravopisu teď není k dispozici.".into())
}

/// Corrections for one word, the most likely first; empty when there are none or the checker cannot answer.
pub fn suggest(word: &str, lang: Lang) -> Vec<String> {
    if !askable(word) {
        return Vec::new();
    }
    let own = word.to_string();
    let mut seen = BTreeSet::new();
    let guesses = ask(|reply| Job::Suggest(own, lang, reply)).flatten().unwrap_or_default();
    guesses.into_iter().filter(|g| g != word && askable(g) && seen.insert(g.clone())).collect()
}

/// "Ignorovat": the word counts as correct until the program is closed. Nothing is written anywhere.
pub fn ignore(word: &str) {
    if askable(word) {
        if let Ok(mut ignored) = IGNORED.lock() {
            ignored.insert(word.to_string());
        }
    }
}

/// "Přidat do slovníku": into the Lab's own file `file`, never into the user's Windows dictionary. Only on a click.
pub fn learn(file: &Path, word: &str) -> Result<(), String> {
    if !learnable(word) {
        return Err("Toto slovo do slovníku přidat nejde.".into());
    }
    with_own(file, |words| {
        if words.contains(word) {
            return Ok(());
        }
        append_word(file, word).map_err(|e| format!("Slovo se nepodařilo uložit do slovníku: {e}"))?;
        words.insert(word.to_string());
        Ok(())
    })
    .unwrap_or_else(|| Err("Slovník teď nejde otevřít.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(words: &[&str]) -> Vec<String> {
        words.iter().map(|w| w.to_string()).collect()
    }

    #[test]
    fn batch_places_are_counted_in_utf16() {
        let (text, spans) = joined(&list(&["žluťoučký", "kůň", "𝔸b", "x"]));
        assert_eq!(text, "žluťoučký kůň 𝔸b x");
        assert_eq!(spans, [(0, 9), (10, 13), (14, 17), (18, 19)]);
        assert_eq!(word_at(&spans, 0), Some(0));
        assert_eq!(word_at(&spans, 12), Some(1));
        assert_eq!(word_at(&spans, 13), None, "the space between words");
        assert_eq!(word_at(&spans, 15), Some(2));
        assert_eq!(word_at(&spans, 18), Some(3));
        assert_eq!(word_at(&spans, 19), None);
        assert_eq!(joined(&[]).1, []);
    }

    #[test]
    fn languages_and_words() {
        assert_eq!(Lang::of(None), Lang::Czech);
        assert_eq!(Lang::of(Some("cs")), Lang::Czech);
        assert_eq!(Lang::of(Some("EN")), Lang::English);
        assert_eq!(Lang::of(Some("en-GB")), Lang::English);
        assert_eq!(Lang::of(Some("english")), Lang::Czech);
        assert!(askable("práce") && askable("student’s"));
        assert!(!askable("") && !askable("dvě slova") && !askable("a\u{0}b") && !askable(&"a".repeat(65)));
        assert!(learnable("Novák") && learnable("pra\u{301}ce") && learnable("e-mail") && learnable("don't"));
        assert!(!learnable("a\nb") && !learnable("--") && !learnable("x<y") && !learnable("#tag"));
        let own: BTreeSet<String> = ["kvantil".to_string(), "Novák".to_string()].into();
        assert!(accepted(&own, "kvantil") && accepted(&own, "Kvantil") && accepted(&own, "Novák"));
        assert!(!accepted(&own, "novák") && !accepted(&own, "kvantily"));
    }

    /// The file helpers only, in a temporary folder: never the app's data folder, never the Windows dictionary.
    #[test]
    fn own_words_file_is_read_and_appended() {
        let dir = std::env::temp_dir().join(format!("tul-writer-spell-{}", std::process::id()));
        let file = dir.join("sub").join("spell-words.txt");
        assert!(load_words(&file).is_empty(), "a missing file is an empty dictionary");
        append_word(&file, "kvantil").unwrap();
        std::fs::write(&file, "\u{feff}kvantil\n# poznámka\n\nNovák").unwrap();
        append_word(&file, "šroub").unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "\u{feff}kvantil\n# poznámka\n\nNovák\nšroub\n");
        assert_eq!(load_words(&file).into_iter().collect::<Vec<_>>(), ["Novák", "kvantil", "šroub"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The real Windows checker. Skips when this computer has no Czech dictionary. Never calls `learn` or `ignore`.
    #[test]
    fn windows_checker_knows_czech() {
        if !available(Lang::Czech) {
            eprintln!("SKIP windows_checker_knows_czech: Windows has no cs-CZ spell checker here");
            return;
        }
        let bad = misspelled(list(&["teplotyy", "voda", "laboratorri", "práce", "Nejlepši", "laboratoři", "teplotyy"]), Lang::Czech, None).unwrap();
        assert_eq!(bad, ["teplotyy", "laboratorri", "Nejlepši"]);
        let guesses = suggest("laboratorri", Lang::Czech);
        assert!(guesses.iter().any(|g| g == "laboratoři"), "{guesses:?}");
        assert!(guesses.iter().all(|g| g != "laboratorri"));
        assert_eq!(misspelled(Vec::new(), Lang::Czech, None).unwrap(), Vec::<String>::new());
        assert!(misspelled(list(&["dvě slova", ""]), Lang::Czech, None).unwrap().is_empty(), "not words: not asked about");
    }

    /// More than one batch, and repeated words in a row (which the checker reports as "delete", not as a misspelling).
    #[test]
    fn windows_checker_batches() {
        if !available(Lang::Czech) {
            eprintln!("SKIP windows_checker_batches: Windows has no cs-CZ spell checker here");
            return;
        }
        let words: Vec<String> = (0..450).map(|i| if i % 3 == 0 { "teplotyy" } else { "voda" }.to_string()).collect();
        let bad = ask(|reply| Job::Check(words, Lang::Czech, reply)).flatten().unwrap();
        assert_eq!(bad.len(), 150);
        assert!(bad.iter().all(|w| w == "teplotyy"));
    }

    /// A language Windows has no dictionary for is "unavailable", not an error or a crash.
    #[test]
    fn missing_language_is_unavailable() {
        std::thread::spawn(|| {
            // SAFETY: a fresh thread of this test; balanced below.
            let init = unsafe { CoInitializeEx(null_mut(), COINIT_MULTITHREADED) };
            assert!(init >= 0);
            if let Some(factory) = Factory::new() {
                assert!(factory.checker("xx-XX").is_none());
                assert!(factory.checker("").is_none());
            }
            // SAFETY: pairs with the CoInitializeEx above; the factory was dropped at the end of its block.
            unsafe { CoUninitialize() };
        })
        .join()
        .unwrap();
        let mut off = Spellers { com: false, factory: None, cs: Slot::Untried, en: Slot::Untried };
        assert!(off.get(Lang::Czech).is_none());
        assert!(off.misspelled(&list(&["teplotyy"]), Lang::Czech).is_none());
    }

    #[test]
    fn windows_checker_english() {
        if !available(Lang::English) {
            eprintln!("SKIP windows_checker_english: Windows has no en-US spell checker here");
            return;
        }
        assert_eq!(misspelled(list(&["training", "acuracy", "accuracy"]), Lang::English, None).unwrap(), ["acuracy"]);
        assert!(suggest("acuracy", Lang::English).iter().any(|g| g == "accuracy"));
        if available(Lang::Czech) {
            // An English term in Czech text is not marked; a Czech typo still is.
            assert_eq!(misspelled(list(&["training", "teplotyy"]), Lang::Czech, None).unwrap(), ["teplotyy"]);
        }
    }
}
