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
    /// Why nothing more may be started, once Stop was pressed or the time is up.
    pub(crate) fn ended(&self) -> Option<String> {
        if self.stops.load(Ordering::SeqCst) != self.stop { return Some(CANCELLED.into()); }
        (Instant::now() > self.deadline).then(|| timed_out_after(self.limit))
    }

    /// `cmd.output()`, but ended (with its child processes) on Stop or when the time is up.
    pub(crate) fn output(&self, cmd: &mut Command, what: &str) -> Result<Output, String> {
        if let Some(why) = self.ended() { return Err(why); }
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("{what}: {e}"))?;
        #[cfg(windows)]
        job::adopt(&child);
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

/// Stop and the time limit live in this process, so nothing it started may outlive it: Windows ends every process of
/// the job when its last handle closes, which happens on a normal exit and on a crash alike.
#[cfg(windows)]
mod job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;

    #[repr(C)]
    #[derive(Default)]
    struct Limits {
        process_time: i64, job_time: i64, flags: u32, min_working_set: usize, max_working_set: usize,
        active_processes: u32, affinity: usize, priority: u32, scheduling: u32,
        io: [u64; 6],
        process_memory: usize, job_memory: usize, peak_process_memory: usize, peak_job_memory: usize,
    }
    const EXTENDED_LIMITS: i32 = 9;
    const KILL_ON_JOB_CLOSE: u32 = 0x2000;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(security: *const c_void, name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(job: *mut c_void, class: i32, info: *const c_void, size: u32) -> i32;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
    }

    /// The job's handle (0 when Windows refused one), kept open until the app ends.
    fn handle() -> usize {
        static JOB: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
        *JOB.get_or_init(|| {
            let limits = Limits { flags: KILL_ON_JOB_CLOSE, ..Limits::default() };
            // SAFETY: `limits` has the layout of JOBOBJECT_EXTENDED_LIMIT_INFORMATION and lives through the call.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if !job.is_null() { SetInformationJobObject(job, EXTENDED_LIMITS, (&limits as *const Limits).cast(), std::mem::size_of::<Limits>() as u32); }
                job as usize
            }
        })
    }

    pub(super) fn adopt(child: &std::process::Child) {
        let job = handle();
        // SAFETY: both handles are open for the whole call. A refusal only means the old behaviour.
        if job != 0 { unsafe { AssignProcessToJobObject(job as *mut c_void, child.as_raw_handle().cast()); } }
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

/// TeX ended well but the document has nothing to typeset, so no PDF was written (an older one may still lie there).
pub(crate) fn no_pages(log: &str) -> bool {
    log.rfind("No pages of output") > log.rfind("Output written on")
}

/// TeX stopped inside an .aux file (-file-line-error names it). TeX writes those only into the build folder.
/// The log is wrapped at 79 characters, and MiKTeX gives the whole path, so a name may run over two lines.
pub(crate) fn stale_aux(log: &str) -> bool {
    let mut joined = String::new();
    for line in log.lines() {
        joined.push_str(line);
        if line.chars().count() != 79 { joined.push('\n'); }
    }
    joined.lines().any(|l| l.split(".aux:").skip(1).any(|rest| rest.split_once(": ").is_some_and(|(n, _)| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))))
}

pub(crate) fn remove_aux(outdir: &Path) {
    for aux in WalkDir::new(outdir).max_depth(8).into_iter().flatten().filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|x| x == "aux")) {
        let _ = std::fs::remove_file(aux.path());
    }
}

/// BibTeX's orders in the .aux of the document and in those of its chapters, read the way BibTeX reads them:
/// an .aux left behind by a chapter that is no longer included does not count.
fn aux_orders(outdir: &Path, stem: &str) -> Vec<String> {
    let mut orders = Vec::new();
    let mut seen = Vec::new();
    let mut files = vec![format!("{stem}.aux")];
    while let Some(file) = files.pop() {
        if seen.contains(&file) { continue; }
        let text = String::from_utf8_lossy(&std::fs::read(outdir.join(&file)).unwrap_or_default()).into_owned();
        seen.push(file);
        for line in text.lines() {
            if let Some(chapter) = line.strip_prefix(r"\@input{").and_then(|l| l.split('}').next()) { files.push(chapter.to_string()); }
            if [r"\citation", r"\bibdata", r"\bibstyle"].iter().any(|p| line.starts_with(p)) { orders.push(line.to_string()); }
        }
    }
    orders
}

/// The names in `\name{a,b}`.
fn names<'a>(orders: &'a [String], name: &str) -> Vec<&'a str> {
    orders.iter().filter_map(|l| l.strip_prefix(name)?.strip_prefix('{')?.split('}').next())
        .flat_map(|l| l.split(',')).map(str::trim).filter(|n| !n.is_empty()).collect()
}

/// The data files biblatex names in the .bcf. None = one that cannot be followed (a pattern, a web address).
fn datasources(bcf: &str) -> Option<Vec<String>> {
    let mut out = Vec::new();
    for part in bcf.split("<bcf:datasource ").skip(1) {
        let (attributes, rest) = part.split_once('>')?;
        if attributes.contains("glob=\"true\"") || attributes.contains("type=\"remote\"") { return None; }
        let name = rest.split_once("</bcf:datasource>")?.0;
        out.push(name.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&"));
    }
    Some(out)
}

fn bcf(outdir: &Path, stem: &str) -> String {
    String::from_utf8_lossy(&std::fs::read(outdir.join(format!("{stem}.bcf"))).unwrap_or_default()).into_owned()
}

/// The tool this document needs, by what its first pass wrote: a .bcf (removed before that pass, so never an old one)
/// is an order for biber, the .aux files hold the orders for BibTeX. None = no citations or no list of references;
/// started anyway, both tools would end with an error although the PDF is fine.
pub(crate) fn bib_tool(outdir: &Path, stem: &str) -> Option<&'static str> {
    if bcf(outdir, stem).contains("<bcf:datasource ") { return Some("biber"); }
    let orders = aux_orders(outdir, stem);
    [r"\citation", r"\bibdata", r"\bibstyle"].iter().all(|n| !names(&orders, n).is_empty()).then_some("bibtex")
}

/// Everything the bibliography tool reads: the citations TeX wrote (BibTeX: lines of the .aux files; biber: the .bcf)
/// and the files named there (.bib also outside the project, the project's own .bst). When it equals the one stored
/// from the last run and the .bbl is there, running the tool again would write the same .bbl.
/// None = some source was not found (it may be one of TeX's own), so the tool has to run every time.
pub(crate) fn bib_inputs(root: &Path, outdir: &Path, stem: &str, tool: &str) -> Option<Vec<u8>> {
    let mut sig = format!("{tool}\0").into_bytes();
    let mut files = Vec::new();
    let find = |names: &[String]| names.iter().flat_map(|n| [root.join(n), outdir.join(n)]).find(|p| p.is_file());
    if tool == "biber" {
        let bcf = bcf(outdir, stem);
        for name in datasources(&bcf)? { files.push(find(&[name])?); }
        files.extend(Some(root.join("biber.conf")).filter(|p| p.is_file()));
        sig.extend(bcf.into_bytes());
    } else {
        let orders = aux_orders(outdir, stem);
        for name in names(&orders, r"\bibdata") { files.push(find(&[format!("{name}.bib"), name.to_string()])?); }
        // A style that is not in the project comes with TeX and does not change.
        for name in names(&orders, r"\bibstyle") { files.extend(find(&[format!("{name}.bst"), name.to_string()])); }
        sig.extend(orders.join("\n").into_bytes());
    }
    for file in files {
        sig.push(0);
        sig.extend(file.to_string_lossy().as_bytes());
        sig.push(0);
        sig.extend(std::fs::read(&file).ok()?);
    }
    Some(sig)
}

/// biber and latexmk look for their helper programs in the folder they run in before they look among the installed
/// ones, and a project from someone else may carry a program of such a name. NoDefaultCurrentDirectoryInExePath does not help.
const TOOLS: &[&str] = &["kpsewhich", "kpsecheck", "pdflatex", "pdftex", "xelatex", "xetex", "lualatex", "luatex", "luahblatex", "luahbtex", "latex", "tex",
    "latexmk", "tectonic", "biber", "bibtex", "bibtex8", "bibtexu", "makeindex", "xindy", "makeglossaries", "perl", "xdvipdfmx", "dvipdfmx", "dvips",
    "ps2pdf", "gs", "gswin32c", "gswin64c", "epstopdf", "repstopdf", "rungs", "mktexpk", "mktextfm", "mktexmf", "mktexlsr", "latexdiff", "latexpand", "synctex", "cmd"];

/// A program in the project folder that would run instead of one of TeX's own.
pub(crate) fn planted_tool(root: &Path) -> Option<String> {
    let runs = std::env::var("PATHEXT").unwrap_or_default().to_ascii_lowercase();
    std::fs::read_dir(root).ok()?.flatten().filter(|e| e.path().is_file()).find_map(|e| {
        let name = e.file_name().to_string_lossy().into_owned();
        let (stem, ext) = name.rsplit_once('.')?;
        let ext = format!(".{}", ext.to_ascii_lowercase());
        let program = [".exe", ".com", ".bat", ".cmd"].contains(&ext.as_str()) || runs.split(';').any(|x| x == ext);
        (program && TOOLS.contains(&stem.to_ascii_lowercase().as_str())).then_some(name)
    })
}

/// An empty folder of our own inside the build folder, for a tool that must not start programs of the project.
/// Inside, so that the paths can stay relative: biber cannot take an absolute one with letters such as "ž".
pub(crate) fn bare_dir(outdir: &Path) -> Result<PathBuf, String> {
    let dir = outdir.join(".tulwriter-bib");
    let _ = std::fs::remove_dir_all(&dir);
    // create_dir fails when anything of that name is left.
    std::fs::create_dir(&dir).map_err(|e| format!("Pomocnou složku {} nejde připravit: {e}", dir.display()))?;
    Ok(dir)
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
    fn a_document_without_pages_is_told_from_one_with_them() {
        assert!(no_pages("(./main.aux)\nNo pages of output.\nTranscript written on build/main.log."));
        assert!(!no_pages("Output written on build/main.pdf (2 pages, 100 bytes)."));
        assert!(!no_pages("No pages of output.\nOutput written on build/main.pdf (1 page)."), "a later run of latexmk made some");
    }

    #[test]
    fn an_error_in_an_old_aux_file_is_recognised() {
        assert!(stale_aux("(./build/main.aux\nbuild/main.aux:2: Undefined control sequence."));
        assert!(stale_aux("build/diff/kapitoly/uvod.aux:4: Undefined control sequence."));
        // MiKTeX: the whole path, wrapped at 79 characters.
        let long = format!("{}\\build\\main.aux:2: Undefined control sequence.", r"C:\Users\novak\AppData\Local\Temp\tulwriter-biber-ž-25580\x\y\z\w");
        let wrapped: Vec<String> = long.chars().collect::<Vec<_>>().chunks(79).map(|c| c.iter().collect()).collect();
        assert!(stale_aux(&wrapped.join("\n")));
        assert!(!stale_aux("main.tex:2: Undefined control sequence.\n(./build/main.aux)"));
        assert!(!stale_aux("(./build/main.aux: tady nic)"));
    }

    #[test]
    fn the_bibliography_tool_runs_only_when_it_has_work() {
        let out = temp("work");
        let aux = |text: &str| std::fs::write(out.join("main.aux"), text).unwrap();
        assert_eq!(bib_tool(&out, "main"), None);
        aux("\\relax\n\\bibstyle{plain}\n\\bibdata{literatura}\n");
        assert_eq!(bib_tool(&out, "main"), None, "nothing is cited");
        aux("\\relax\n\\citation{a}\n");
        assert_eq!(bib_tool(&out, "main"), None, "no list of references");
        aux("\\relax\n\\citation{a}\n\\bibstyle{plain}\n\\bibdata{literatura}\n");
        assert_eq!(bib_tool(&out, "main"), Some("bibtex"));
        // Citations in a chapter count while the chapter belongs to the document.
        std::fs::create_dir_all(out.join("kapitoly")).unwrap();
        std::fs::write(out.join("kapitoly/uvod.aux"), "\\relax\n\\citation{b}\n").unwrap();
        aux("\\relax\n\\bibstyle{plain}\n\\bibdata{literatura}\n");
        assert_eq!(bib_tool(&out, "main"), None, "the .aux of a removed chapter");
        aux("\\relax\n\\@input{kapitoly/uvod.aux}\n\\bibstyle{plain}\n\\bibdata{literatura}\n");
        assert_eq!(bib_tool(&out, "main"), Some("bibtex"));
        // biblatex with biber writes a .bcf; without \addbibresource biber has nothing to read.
        std::fs::write(out.join("main.bcf"), "<bcf:controlfile></bcf:controlfile>").unwrap();
        aux("\\relax\n");
        assert_eq!(bib_tool(&out, "main"), None);
        std::fs::write(out.join("main.bcf"), "<bcf:datasource type=\"file\" datatype=\"bibtex\" glob=\"false\">a.bib</bcf:datasource>").unwrap();
        assert_eq!(bib_tool(&out, "main"), Some("biber"));
        let _ = std::fs::remove_dir_all(&out);
    }

    #[test]
    fn sources_outside_the_project_and_its_own_styles_count() {
        // As the app passes it: canonical, which on Windows means \\?\ paths without "..".
        let base = temp("sources").canonicalize().unwrap();
        let (root, out) = (base.join("prace"), base.join("prace/build"));
        std::fs::create_dir_all(&out).unwrap();
        let bibtex = || bib_inputs(&root, &out, "main", "bibtex");
        std::fs::write(out.join("main.aux"), "\\citation{a}\n\\bibstyle{muj}\n\\bibdata{../shared,a}\n").unwrap();
        std::fs::write(root.join("a.bib"), "@book{a}").unwrap();
        assert_eq!(bibtex(), None, "a source that is not found is never trusted");
        std::fs::write(base.join("shared.bib"), "@book{s, title={Puvodni}}").unwrap();
        let first = bibtex().unwrap();
        assert_eq!(bibtex().unwrap(), first);
        std::fs::write(base.join("shared.bib"), "@book{s, title={Opraveny}}").unwrap();
        let shared = bibtex().unwrap();
        assert_ne!(shared, first, "../shared.bib");
        std::fs::write(root.join("muj.bst"), "ENTRY{}{}{}").unwrap();
        let styled = bibtex().unwrap();
        assert_ne!(styled, shared, "a style added to the project");
        std::fs::write(root.join("muj.bst"), "ENTRY{title}{}{}").unwrap();
        assert_ne!(bibtex().unwrap(), styled);

        let biber = || bib_inputs(&root, &out, "main", "biber");
        let source = |name: &str, kind: &str, glob: &str| std::fs::write(out.join("main.bcf"), format!("<bcf:datasource type=\"{kind}\" datatype=\"bibtex\" glob=\"{glob}\">{name}</bcf:datasource>")).unwrap();
        let library = base.join("Zotero & spol.bib");
        source(&library.to_string_lossy().replace('\\', "/").replace('&', "&amp;"), "file", "false");
        assert_eq!(biber(), None);
        std::fs::write(&library, "@book{z}").unwrap();
        let first = biber().unwrap();
        std::fs::write(&library, "@book{z, year={2026}}").unwrap();
        assert_ne!(biber().unwrap(), first, "an absolute path");
        source("*.bib", "file", "true");
        assert_eq!(biber(), None);
        source("https://example.org/a.bib", "remote", "false");
        assert_eq!(biber(), None);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_program_named_like_a_tool_of_tex_is_noticed() {
        let root = temp("planted");
        for fine in ["main.tex", "biber.conf", "graf.exe", "latex.txt", "perl"] { std::fs::write(root.join(fine), "").unwrap(); }
        std::fs::create_dir(root.join("tex.exe")).unwrap();
        assert_eq!(planted_tool(&root), None);
        std::fs::write(root.join("KpseWhich.EXE"), "").unwrap();
        assert_eq!(planted_tool(&root).as_deref(), Some("KpseWhich.EXE"));
        std::fs::create_dir_all(root.join("build/.tulwriter-bib")).unwrap();
        std::fs::write(root.join("build/.tulwriter-bib/kpsewhich.exe"), "").unwrap();
        let dir = bare_dir(&root.join("build")).unwrap();
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_bibliography_inputs_change_with_citations_and_bib_files_only() {
        let root = temp("bib");
        let out = root.join("build");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(root.join("literatura.bib"), "@book{a, title={A}}").unwrap();
        std::fs::write(out.join("main.aux"), "\\relax\n\\citation{a}\n\\bibdata{literatura}\n\\newlabel{x}{1}\n").unwrap();
        let bibtex = || bib_inputs(&root, &out, "main", "bibtex").unwrap();
        let first = bibtex();
        std::fs::write(root.join("jina.bib"), "a .bib the document does not name").unwrap();
        std::fs::write(out.join("main.aux"), "\\relax\n\\citation{a}\n\\bibdata{literatura}\n\\newlabel{x}{2}\n").unwrap();
        assert_eq!(bibtex(), first, "a new page number is not a new citation");
        std::fs::write(out.join("main.aux"), "\\relax\n\\citation{a}\n\\citation{b}\n\\bibdata{literatura}\n").unwrap();
        let cited = bibtex();
        assert_ne!(cited, first);
        std::fs::write(root.join("literatura.bib"), "@book{a, title={B}}").unwrap();
        assert_ne!(bibtex(), cited);
        std::fs::write(out.join("main.bcf"), "<bcf/>").unwrap();
        let biber = bib_inputs(&root, &out, "main", "biber");
        std::fs::write(out.join("main.bcf"), "<bcf>b</bcf>").unwrap();
        assert_ne!(bib_inputs(&root, &out, "main", "biber"), biber);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The process that a_compile_does_not_outlive_the_app starts and kills.
    #[test]
    #[ignore]
    fn app_that_gets_killed() {
        let Some(file) = std::env::var_os("TULWRITER_TEST_HELD_FILE") else { return };
        let mut child = Command::new("cmd");
        // The child holds the file open for as long as it runs.
        child.args(["/d", "/c", "ping -n 60 127.0.0.1 > held.txt"]).current_dir(Path::new(&file).parent().unwrap());
        let _ = Run::with_limit(LONG).output(&mut child, "ping");
    }

    #[cfg(windows)]
    #[test]
    fn a_compile_does_not_outlive_the_app() {
        let dir = temp("job");
        let held = dir.join("held.txt");
        let wait = |what: &dyn Fn() -> bool| { let start = Instant::now(); while !what() && start.elapsed() < Duration::from_secs(15) { std::thread::sleep(Duration::from_millis(50)); } what() };
        let mut app = Command::new(std::env::current_exe().unwrap()).args(["--ignored", "--exact", "compile_run::tests::app_that_gets_killed"])
            .env("TULWRITER_TEST_HELD_FILE", &held).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        assert!(wait(&|| std::fs::metadata(&held).is_ok_and(|m| m.len() > 0)), "the child did not start");
        assert!(std::fs::remove_file(&held).is_err(), "the child should hold the file");
        app.kill().unwrap();
        app.wait().unwrap();
        assert!(wait(&|| std::fs::remove_file(&held).is_ok() || !held.exists()), "the child still runs after the app is gone");
        let _ = std::fs::remove_dir_all(&dir);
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
