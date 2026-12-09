//! COMPILE-001: TeX runs that can be stopped or time out, and the checks that let a compile skip passes
//! (and the bibliography tool) whose result would not change, the way latexmk decides.
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use walkdir::WalkDir;

/// A whole compile (every pass and tool) longer than this is stopped: a document caught in a loop must not
/// hold the app for ever. TULWRITER_COMPILE_LIMIT_SECS (at least 5) shortens it for the Lab's window tests.
pub(crate) fn limit() -> Duration {
    static LIMIT: std::sync::OnceLock<Duration> = std::sync::OnceLock::new();
    *LIMIT.get_or_init(|| std::env::var("TULWRITER_COMPILE_LIMIT_SECS").ok().and_then(|v| v.parse::<u64>().ok())
        .map(|s| Duration::from_secs(s.max(5))).unwrap_or(Duration::from_secs(5 * 60)))
}
pub(crate) const CANCELLED: &str = "Překlad byl zastaven.";
pub(crate) fn timed_out() -> String { timed_out_after(limit()) }
fn timed_out_after(limit: Duration) -> String {
    let secs = limit.as_secs();
    let span = if secs >= 60 && secs % 60 == 0 { format!("{} min", secs / 60) } else { format!("{secs} s") };
    format!("Překlad trval déle než {span}, a proto byl zastaven. Dokument se možná zacyklil (například makro, které volá samo sebe). Podívejte se na poslední úpravu.")
}

/// Each press of Stop moves this on; every run started before it ends.
static STOP: AtomicU64 = AtomicU64::new(0);
pub(crate) fn stop_all() { STOP.fetch_add(1, Ordering::SeqCst); }

/// One compile: when it must end, and which Stop it has seen.
#[derive(Clone, Copy)]
pub(crate) struct Run { stops: &'static AtomicU64, stop: u64, deadline: Instant, limit: Duration }

impl Run {
    pub(crate) fn start() -> Self { Self::with_limit(limit()) }
    pub(crate) fn with_limit(limit: Duration) -> Self { Self::watching(&STOP, limit) }
    /// A run that listens to `stops` (the app's Stop, or a test's own counter).
    fn watching(stops: &'static AtomicU64, limit: Duration) -> Self { Self { stops, stop: stops.load(Ordering::SeqCst), deadline: Instant::now() + limit, limit } }
    fn ended(&self) -> Option<String> {
        if self.stops.load(Ordering::SeqCst) != self.stop { return Some(CANCELLED.into()); }
        (Instant::now() > self.deadline).then(|| timed_out_after(self.limit))
    }

    /// `cmd.output()`, but ended (with its child processes) on Stop or when the time is up.
    pub(crate) fn output(&self, cmd: &mut Command, what: &str) -> Result<Output, String> {
        if let Some(why) = self.ended() { return Err(why); }
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("{what}: {e}"))?;
        let reader = |pipe: Option<Box<dyn Read + Send>>| std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe { let _ = pipe.read_to_end(&mut bytes); }
            bytes
        });
        let out = reader(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
        let err = reader(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(e) => return Err(format!("{what}: {e}")),
            }
            if let Some(why) = self.ended() {
                kill_tree(&mut child);
                let _ = child.wait();
                let _ = (out.join(), err.join());
                return Err(why);
            }
            std::thread::sleep(Duration::from_millis(40));
        };
        Ok(Output { status, stdout: out.join().unwrap_or_default(), stderr: err.join().unwrap_or_default() })
    }
}

/// MiKTeX's xelatex.exe and friends start the real engine as a child: the whole tree has to go.
fn kill_tree(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let taskkill = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join("System32").join("taskkill.exe");
        let _ = Command::new(taskkill).args(["/T", "/F", "/PID", &child.id().to_string()])
            .creation_flags(0x0800_0000).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let _ = child.kill();
}

/// What the next TeX pass reads from the build folder. When a pass leaves it as it found it, another pass would
/// make the same PDF.
const READ_BACK: &[&str] = &["aux", "toc", "lof", "lot", "out", "bbl", "nav", "snm", "ind", "loa", "lol"];
pub(crate) type State = BTreeMap<PathBuf, Vec<u8>>;

pub(crate) fn state(outdir: &Path) -> State {
    WalkDir::new(outdir).max_depth(8).into_iter().flatten()
        .filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|x| READ_BACK.iter().any(|r| x.eq_ignore_ascii_case(r))))
        .filter_map(|e| Some((e.path().to_path_buf(), std::fs::read(e.path()).ok()?)))
        .collect()
}

/// The log asks for another pass (LaTeX, hyperref, biblatex, longtable and others say it this way).
pub(crate) fn asks_rerun(log: &str) -> bool {
    ["Rerun to get", "may have changed. Rerun", "Please rerun LaTeX", "Please (re)run", "Rerun LaTeX"].iter().any(|s| log.contains(s))
}

/// Everything the bibliography tool reads: the citations TeX wrote (BibTeX: lines of the .aux files; biber: the .bcf)
/// and every .bib file of the project. When it equals the one stored from the last run and the .bbl is there,
/// running the tool again would write the same .bbl.
pub(crate) fn bib_inputs(root: &Path, outdir: &Path, stem: &str, tool: &str, skip: &[&str]) -> Vec<u8> {
    let mut sig = Vec::new();
    if tool == "biber" {
        sig.extend(std::fs::read(outdir.join(format!("{stem}.bcf"))).unwrap_or_default());
    } else {
        let mut auxes: Vec<PathBuf> = WalkDir::new(outdir).max_depth(8).into_iter().flatten()
            .filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|x| x == "aux"))
            .map(|e| e.into_path()).collect();
        auxes.sort();
        for aux in auxes {
            let text = std::fs::read(&aux).unwrap_or_default();
            for line in text.split(|b| *b == b'\n') {
                if [&b"\\citation"[..], b"\\bibdata", b"\\bibstyle"].iter().any(|p| line.starts_with(p)) {
                    sig.extend_from_slice(line);
                    sig.push(b'\n');
                }
            }
        }
    }
    let mut bibs: Vec<PathBuf> = WalkDir::new(root).max_depth(8).into_iter()
        .filter_entry(|e| { let n = e.file_name().to_string_lossy(); e.depth() == 0 || !(n.starts_with('.') || skip.contains(&n.as_ref())) })
        .flatten()
        .filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("bib")))
        .map(|e| e.into_path()).collect();
    bibs.sort();
    for bib in bibs {
        sig.extend(bib.to_string_lossy().as_bytes());
        sig.push(0);
        sig.extend(std::fs::read(&bib).unwrap_or_default());
        sig.push(0);
    }
    sig
}

/// Where the inputs of the last successful bibliography run are kept.
pub(crate) fn bib_stamp(outdir: &Path, stem: &str) -> PathBuf { outdir.join(format!("{stem}.tulwriter-bib")) }

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tulwriter-compile-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_pass_that_leaves_the_build_folder_alone_needs_no_other() {
        let dir = temp("state");
        std::fs::create_dir_all(dir.join("kapitoly")).unwrap();
        std::fs::write(dir.join("main.aux"), "\\newlabel{a}{1}").unwrap();
        std::fs::write(dir.join("kapitoly/uvod.aux"), "\\newlabel{b}{2}").unwrap();
        std::fs::write(dir.join("main.log"), "changes every time").unwrap();
        let before = state(&dir);
        assert_eq!(before.len(), 2, "logs and PDFs are not read back");
        std::fs::write(dir.join("main.log"), "other").unwrap();
        assert_eq!(state(&dir), before);
        std::fs::write(dir.join("kapitoly/uvod.aux"), "\\newlabel{b}{3}").unwrap();
        assert_ne!(state(&dir), before, "a chapter's aux counts too");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rerun_requests_of_the_usual_packages_are_heard() {
        assert!(asks_rerun("LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right."));
        assert!(asks_rerun("Package rerunfilecheck Warning: File `main.out' has changed.\n(rerunfilecheck) Rerun to get outlines right"));
        assert!(asks_rerun("Package biblatex Warning: Please rerun LaTeX."));
        assert!(!asks_rerun("LaTeX Warning: There were undefined references."));
    }

    #[test]
    fn the_bibliography_inputs_change_with_citations_and_bib_files_only() {
        let root = temp("bib");
        let out = root.join("build");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(root.join("literatura.bib"), "@book{a, title={A}}").unwrap();
        std::fs::write(out.join("main.aux"), "\\relax\n\\citation{a}\n\\bibdata{literatura}\n\\newlabel{x}{1}\n").unwrap();
        std::fs::write(out.join("stale.bib"), "a .bib inside the build folder is not the user's").unwrap();
        let first = bib_inputs(&root, &out, "main", "bibtex", &["build"]);
        std::fs::write(out.join("main.aux"), "\\relax\n\\citation{a}\n\\bibdata{literatura}\n\\newlabel{x}{2}\n").unwrap();
        assert_eq!(bib_inputs(&root, &out, "main", "bibtex", &["build"]), first, "a new page number is not a new citation");
        std::fs::write(out.join("main.aux"), "\\relax\n\\citation{a}\n\\citation{b}\n\\bibdata{literatura}\n").unwrap();
        let cited = bib_inputs(&root, &out, "main", "bibtex", &["build"]);
        assert_ne!(cited, first);
        std::fs::write(root.join("literatura.bib"), "@book{a, title={B}}").unwrap();
        assert_ne!(bib_inputs(&root, &out, "main", "bibtex", &["build"]), cited);
        std::fs::write(out.join("main.bcf"), "<bcf/>").unwrap();
        let biber = bib_inputs(&root, &out, "main", "biber", &["build"]);
        std::fs::write(out.join("main.bcf"), "<bcf>b</bcf>").unwrap();
        assert_ne!(bib_inputs(&root, &out, "main", "biber", &["build"]), biber);
        let _ = std::fs::remove_dir_all(&root);
    }

    const LONG: Duration = Duration::from_secs(60);

    #[test]
    fn a_run_is_ended_by_stop_and_by_its_time_limit() {
        let sleeper = || { let mut c = Command::new("cmd"); c.args(["/d", "/c", "ping", "-n", "30", "127.0.0.1"]); c };
        let run = Run::with_limit(Duration::from_millis(400));
        let started = Instant::now();
        let err = run.output(&mut sleeper(), "ping").unwrap_err();
        assert_eq!(err, timed_out_after(Duration::from_millis(400)));
        assert!(timed_out().contains("5 min") || std::env::var("TULWRITER_COMPILE_LIMIT_SECS").is_ok());
        assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());

        // Its own Stop: the app's one would also end compiles of other tests running at the same time.
        static TEST_STOP: AtomicU64 = AtomicU64::new(0);
        let run = Run::watching(&TEST_STOP, LONG);
        let stopper = std::thread::spawn(|| { std::thread::sleep(Duration::from_millis(400)); TEST_STOP.fetch_add(1, Ordering::SeqCst); });
        let started = Instant::now();
        assert_eq!(run.output(&mut sleeper(), "ping").unwrap_err(), CANCELLED);
        assert!(started.elapsed() < Duration::from_secs(10));
        stopper.join().unwrap();
        // A later compile is not stopped by an earlier Stop.
        let out = Run::watching(&TEST_STOP, LONG).output(Command::new("cmd").args(["/d", "/c", "echo", "hotovo"]), "echo").unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).contains("hotovo"));
    }
}
