//! WORD-DOCX-001: a Word .docx turned into a NEW chapter file of the open project (one way, nothing is overwritten).
//! Variant A of the proposal: an own small XML reader (elements, attributes, text, the five entities, character
//! references, CDATA; no DTD), so no new dependency. Only a subset of WordprocessingML is converted; everything else
//! stays in the chapter as a `% DOCX:` comment with its text, so nothing is lost silently.
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

const MAX_DOCX: u64 = 50 * 1024 * 1024;
const MAX_PART: u64 = 30 * 1024 * 1024;
const MAX_IMAGE: u64 = 8 * 1024 * 1024;
const MAX_TOTAL: u64 = 150 * 1024 * 1024;
const MAX_IMAGES: usize = 200;
const MAX_DEPTH: usize = 256;
const MAX_NODES: usize = 2_000_000;

// ---------- the XML reader ----------
#[derive(Debug, Clone)]
pub(crate) enum X {
    El(El),
    Text(String),
}
#[derive(Debug, Clone, Default)]
pub(crate) struct El {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub kids: Vec<X>,
}
/// The local part of a qualified name: `w:p` → `p`.
fn local(name: &str) -> &str {
    name.rsplit(':').next().unwrap_or(name)
}
impl El {
    fn is(&self, name: &str) -> bool {
        local(&self.name) == name
    }
    fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| local(k) == name).map(|(_, v)| v.as_str())
    }
    fn els(&self) -> impl Iterator<Item = &El> {
        self.kids.iter().filter_map(|k| if let X::El(e) = k { Some(e) } else { None })
    }
    fn child(&self, name: &str) -> Option<&El> {
        self.els().find(|e| e.is(name))
    }
    /// The first element of this name anywhere below (depth first).
    fn find(&self, name: &str) -> Option<&El> {
        for e in self.els() {
            if e.is(name) {
                return Some(e);
            }
            if let Some(found) = e.find(name) {
                return Some(found);
            }
        }
        None
    }
    /// All text of `t` elements below (w:t, m:t, a:t), for comments about what was not converted.
    fn all_text(&self) -> String {
        let mut out = String::new();
        fn walk(e: &El, out: &mut String) {
            for k in &e.kids {
                match k {
                    X::El(c) if c.is("t") || c.is("delText") => {
                        if !c.is("delText") {
                            for t in &c.kids {
                                if let X::Text(s) = t { out.push_str(s); }
                            }
                        }
                    }
                    X::El(c) if c.is("p") => { walk(c, out); out.push(' '); }
                    X::El(c) if c.is("tab") => out.push(' '),
                    X::El(c) => walk(c, out),
                    X::Text(_) => {}
                }
            }
        }
        walk(self, &mut out);
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }
    fn text(&self) -> String {
        self.kids.iter().map(|k| if let X::Text(s) = k { s.as_str() } else { "" }).collect()
    }
}

fn entity(name: &str) -> Result<char, String> {
    Ok(match name {
        "lt" => '<',
        "gt" => '>',
        "amp" => '&',
        "quot" => '"',
        "apos" => '\'',
        _ => {
            let code = if let Some(hex) = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok()
            } else if let Some(dec) = name.strip_prefix('#') {
                dec.parse().ok()
            } else {
                None
            };
            code.and_then(char::from_u32).ok_or_else(|| format!("XML: neznámá entita &{name};"))?
        }
    })
}
fn unescape(raw: &str) -> Result<String, String> {
    if !raw.contains('&') {
        return Ok(raw.to_string());
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let end = rest[at..].find(';').ok_or("XML: neukončená entita")?;
        out.push(entity(&rest[at + 1..at + end])?);
        rest = &rest[at + end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

/// The document element of an XML text. A DTD (and so any entity declaration) is refused.
pub(crate) fn parse_xml(xml: &str) -> Result<El, String> {
    let xml = xml.trim_start_matches('\u{feff}');
    let bytes = xml.as_bytes();
    let mut stack: Vec<El> = vec![El { name: "#document".into(), ..El::default() }];
    let (mut i, mut nodes) = (0usize, 0usize);
    while i < bytes.len() {
        if bytes[i] != b'<' {
            let end = xml[i..].find('<').map_or(xml.len(), |e| i + e);
            let text = unescape(&xml[i..end])?;
            if stack.len() > 1 && !text.is_empty() {
                stack.last_mut().unwrap().kids.push(X::Text(text));
            }
            i = end;
            continue;
        }
        let rest = &xml[i..];
        if rest.starts_with("<?") {
            i += rest.find("?>").ok_or("XML: neukončená instrukce")? + 2;
        } else if rest.starts_with("<!--") {
            i += rest.find("-->").ok_or("XML: neukončený komentář")? + 3;
        } else if rest.starts_with("<![CDATA[") {
            let end = rest.find("]]>").ok_or("XML: neukončená sekce CDATA")?;
            if stack.len() > 1 {
                stack.last_mut().unwrap().kids.push(X::Text(rest[9..end].to_string()));
            }
            i += end + 3;
        } else if rest.starts_with("<!") {
            return Err("XML: definice typu dokumentu (DTD) není povolená.".into());
        } else if rest.starts_with("</") {
            let end = rest.find('>').ok_or("XML: neukončená značka")?;
            let name = rest[2..end].trim();
            let el = stack.pop().ok_or("XML: nadbytečná koncová značka")?;
            if el.name != name || stack.is_empty() {
                return Err(format!("XML: koncová značka {name} nesedí"));
            }
            stack.last_mut().unwrap().kids.push(X::El(el));
            i += end + 1;
        } else {
            // A start tag: the name, then attributes up to > or />; quoted values may hold '>'.
            let mut j = i + 1;
            while j < bytes.len() && !bytes[j].is_ascii_whitespace() && bytes[j] != b'>' && bytes[j] != b'/' { j += 1; }
            let name = xml[i + 1..j].to_string();
            if name.is_empty() {
                return Err("XML: značka bez jména".into());
            }
            let mut attrs = Vec::new();
            let empty;
            loop {
                while j < bytes.len() && bytes[j].is_ascii_whitespace() { j += 1; }
                if j >= bytes.len() {
                    return Err("XML: neukončená značka".into());
                }
                if bytes[j] == b'>' { empty = false; j += 1; break; }
                if bytes[j] == b'/' && bytes.get(j + 1) == Some(&b'>') { empty = true; j += 2; break; }
                let start = j;
                while j < bytes.len() && bytes[j] != b'=' && !bytes[j].is_ascii_whitespace() { j += 1; }
                let key = xml[start..j].to_string();
                while j < bytes.len() && bytes[j].is_ascii_whitespace() { j += 1; }
                if bytes.get(j) != Some(&b'=') {
                    return Err(format!("XML: atribut {key} bez hodnoty"));
                }
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() { j += 1; }
                let quote = *bytes.get(j).ok_or("XML: neukončená značka")?;
                if quote != b'"' && quote != b'\'' {
                    return Err("XML: hodnota atributu bez uvozovek".into());
                }
                let end = xml[j + 1..].find(quote as char).ok_or("XML: neukončená hodnota atributu")? + j + 1;
                attrs.push((key, unescape(&xml[j + 1..end])?));
                j = end + 1;
            }
            nodes += 1;
            if nodes > MAX_NODES || stack.len() > MAX_DEPTH {
                return Err("Dokument Wordu je příliš velký nebo hluboko vnořený.".into());
            }
            let el = El { name, attrs, kids: Vec::new() };
            if empty {
                stack.last_mut().unwrap().kids.push(X::El(el));
            } else {
                stack.push(el);
            }
            i = j;
        }
    }
    if stack.len() != 1 {
        return Err("XML: neukončený prvek".into());
    }
    stack.pop().unwrap().els().next().cloned().ok_or_else(|| "XML: prázdný dokument".into())
}

// ---------- LaTeX text ----------
/// Plain text written so LaTeX prints it as it is.
pub(crate) fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\textbackslash{}"),
            '{' | '}' | '$' | '&' | '#' | '%' | '_' => { out.push('\\'); out.push(c); }
            '~' => out.push_str("\\textasciitilde{}"),
            '^' => out.push_str("\\textasciicircum{}"),
            '\u{a0}' => out.push('~'),
            '\u{ad}' => out.push_str("\\-"),
            '\t' | '\n' | '\r' => out.push(' '),
            c if c.is_control() || c == '\u{feff}' => {}
            c => out.push(c),
        }
    }
    out
}
/// A comment line: what Word had there, so the author can convert it by hand.
fn comment(what: &str, text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = text.chars().take(400).collect();
    if short.is_empty() { format!("% DOCX: {what}") } else { format!("% DOCX: {what}: {short}") }
}

// ---------- the parts of the document ----------
#[derive(Default)]
struct Parts {
    /// styleId → (name in lower case, heading level from the style's outline level)
    styles: HashMap<String, (String, Option<u8>)>,
    /// numId → level → is it a bullet list
    numbering: HashMap<String, HashMap<u8, bool>>,
    rels: HashMap<String, String>,
    external: Vec<String>,
    footnotes: HashMap<String, El>,
}
fn read_parts(styles: Option<&El>, numbering: Option<&El>, rels: Option<&El>, footnotes: Option<&El>) -> Parts {
    let mut p = Parts::default();
    if let Some(s) = styles {
        for st in s.els().filter(|e| e.is("style")) {
            let Some(id) = st.attr("styleId") else { continue };
            let name = st.child("name").and_then(|n| n.attr("val")).unwrap_or("").to_lowercase();
            let outline = st.child("pPr").and_then(|p| p.child("outlineLvl")).and_then(|o| o.attr("val")).and_then(|v| v.parse::<u8>().ok()).map(|v| v + 1);
            p.styles.insert(id.to_string(), (name, outline));
        }
    }
    if let Some(n) = numbering {
        let mut abstracts: HashMap<String, HashMap<u8, bool>> = HashMap::new();
        for a in n.els().filter(|e| e.is("abstractNum")) {
            let Some(id) = a.attr("abstractNumId") else { continue };
            let levels = a.els().filter(|e| e.is("lvl")).filter_map(|l| {
                let level = l.attr("ilvl")?.parse::<u8>().ok()?;
                let fmt = l.child("numFmt").and_then(|f| f.attr("val")).unwrap_or("bullet");
                Some((level, fmt == "bullet" || fmt == "none"))
            }).collect();
            abstracts.insert(id.to_string(), levels);
        }
        for num in n.els().filter(|e| e.is("num")) {
            let (Some(id), Some(a)) = (num.attr("numId"), num.child("abstractNumId").and_then(|a| a.attr("val"))) else { continue };
            if let Some(levels) = abstracts.get(a) { p.numbering.insert(id.to_string(), levels.clone()); }
        }
    }
    if let Some(r) = rels {
        for rel in r.els().filter(|e| e.is("Relationship")) {
            let (Some(id), Some(target)) = (rel.attr("Id"), rel.attr("Target")) else { continue };
            if rel.attr("TargetMode") == Some("External") { p.external.push(id.to_string()); } else { p.rels.insert(id.to_string(), target.to_string()); }
        }
    }
    if let Some(f) = footnotes {
        for note in f.els().filter(|e| e.is("footnote")) {
            if note.attr("type").is_some_and(|t| t != "normal") { continue; }
            if let Some(id) = note.attr("id") { p.footnotes.insert(id.to_string(), note.clone()); }
        }
    }
    p
}

#[derive(Debug, Clone, PartialEq)]
enum Block {
    Para(String),
    Heading(u8, String),
    Item { bullet: bool, level: u8, text: String },
    Caption(String),
    Table(Vec<Vec<String>>),
    Figure(Vec<String>),
    Comment(String),
    PageBreak,
}

#[derive(Clone, Copy, Default, PartialEq)]
struct Format { bold: bool, italic: bool, underline: bool, smallcaps: bool, sup: bool, sub: bool }
fn on(e: Option<&El>) -> bool {
    e.is_some_and(|e| !matches!(e.attr("val"), Some("0") | Some("false") | Some("none")))
}
fn format_of(run: &El) -> Format {
    let Some(pr) = run.child("rPr") else { return Format::default() };
    let align = pr.child("vertAlign").and_then(|v| v.attr("val"));
    Format { bold: on(pr.child("b")), italic: on(pr.child("i")), underline: on(pr.child("u")), smallcaps: on(pr.child("smallCaps")),
        sup: align == Some("superscript"), sub: align == Some("subscript") }
}
fn wrap(format: Format, text: &str) -> String {
    if text.trim().is_empty() { return text.to_string(); }
    let mut out = text.to_string();
    for (yes, cmd) in [(format.sub, "textsubscript"), (format.sup, "textsuperscript"), (format.smallcaps, "textsc"), (format.underline, "underline"), (format.italic, "textit"), (format.bold, "textbf")] {
        if yes { out = format!("\\{cmd}{{{out}}}"); }
    }
    out
}

/// What a paragraph's runs give: the text (LaTeX), pictures in it, comments to put after it.
#[derive(Default)]
struct Inline { pieces: Vec<(Format, String)>, raw: Vec<String>, images: Vec<String>, notes: Vec<String>, page_break: bool, field: u8 }
impl Inline {
    fn push(&mut self, format: Format, text: String) {
        if let Some(last) = self.pieces.last_mut() {
            if last.0 == format { last.1.push_str(&text); return; }
        }
        self.pieces.push((format, text));
    }
    fn latex(&self) -> String {
        let mut out: String = self.pieces.iter().map(|(f, t)| wrap(*f, t)).collect();
        for r in &self.raw { out.push_str(r); }
        let out = out.split(' ').filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
        out.trim().trim_end_matches("\\newline").trim().to_string()
    }
}

struct Converter<'a> {
    parts: &'a Parts,
    warnings: Vec<String>,
    images: Vec<String>,
    counts: Counts,
    in_footnote: bool,
}
#[derive(serde::Serialize, Default, Debug, Clone, PartialEq)]
pub(crate) struct Counts { pub paragraphs: usize, pub headings: usize, pub lists: usize, pub tables: usize, pub images: usize, pub footnotes: usize, pub comments: usize }

impl<'a> Converter<'a> {
    fn warn(&mut self, what: &str) {
        if !self.warnings.iter().any(|w| w == what) { self.warnings.push(what.to_string()); }
    }
    fn runs(&mut self, parent: &El, into: &mut Inline) {
        for e in parent.els() {
            match local(&e.name) {
                "r" => self.run(e, into),
                "hyperlink" | "smartTag" | "ins" | "customXml" | "dir" | "bdo" => self.runs(e, into),
                "sdt" => if let Some(c) = e.child("sdtContent") { self.runs(c, into) },
                "fldSimple" => {
                    if e.attr("instr").is_some_and(|i| i.contains("CITATION") || i.contains("REF") || i.contains("ADDIN")) {
                        self.warn("Citace a křížové odkazy Wordu jsou převedené jen jako text.");
                    }
                    self.runs(e, into);
                }
                "oMath" | "oMathPara" => {
                    into.notes.push(comment("rovnice (převeďte ručně)", &e.all_text()));
                    into.push(Format::default(), " [rovnice] ".into());
                    self.warn("Rovnice Wordu (OMML) nejsou převedené; v textu je [rovnice] a komentář % DOCX.");
                }
                "del" | "moveFrom" => {}
                "moveTo" => self.runs(e, into),
                _ => {}
            }
        }
    }
    fn run(&mut self, run: &El, into: &mut Inline) {
        let format = format_of(run);
        for e in run.els() {
            match local(&e.name) {
                "fldChar" => match e.attr("fldCharType") {
                    Some("begin") => into.field = 1,
                    Some("separate") => into.field = 2,
                    Some("end") => into.field = 0,
                    _ => {}
                },
                "instrText" => {
                    let code = e.text();
                    if code.contains("CITATION") || code.contains("ADDIN") || code.contains("REF ") || code.contains("NOTEREF") {
                        self.warn("Citace a křížové odkazy Wordu jsou převedené jen jako text.");
                    }
                }
                _ if into.field == 1 => {}
                "t" => into.push(format, escape(&e.text())),
                "tab" | "ptab" => into.push(format, " ".into()),
                "noBreakHyphen" => into.push(format, "-".into()),
                "softHyphen" => into.push(format, "\\-".into()),
                "br" | "cr" => {
                    if e.attr("type") == Some("page") { into.page_break = true; } else { into.push(Format::default(), " \\newline ".into()); }
                }
                "footnoteReference" => {
                    if self.in_footnote { continue; }
                    let Some(note) = e.attr("id").and_then(|id| self.parts.footnotes.get(id)).cloned() else { continue };
                    self.in_footnote = true;
                    let mut text = Inline::default();
                    for p in note.els().filter(|p| p.is("p")) {
                        let mut one = Inline::default();
                        self.runs(p, &mut one);
                        let t = one.latex();
                        if !t.is_empty() { if !text.pieces.is_empty() { text.push(Format::default(), " ".into()); } text.push(Format::default(), t); }
                    }
                    self.in_footnote = false;
                    into.raw_flush(format);
                    into.push(Format::default(), format!("\\footnote{{{}}}", text.latex()));
                    self.counts.footnotes += 1;
                }
                "endnoteReference" => self.warn("Vysvětlivky (endnotes) nejsou převedené."),
                "commentReference" | "annotationRef" => self.warn("Komentáře Wordu nejsou převedené; převzato je aktuální znění."),
                "drawing" | "pict" | "object" => self.drawing(e, into),
                "AlternateContent" => {
                    if let Some(choice) = e.child("Choice").or_else(|| e.child("Fallback")) { self.run(&El { kids: choice.kids.clone(), ..run.clone() }, into); }
                }
                "sym" => { self.warn("Symboly Wordu (Wingdings…) nejsou převedené."); }
                _ => {}
            }
        }
    }
    fn drawing(&mut self, e: &El, into: &mut Inline) {
        if let Some(box_) = e.find("txbxContent") {
            into.notes.push(comment("textové pole", &box_.all_text()));
            self.warn("Textová pole jsou jen jako komentář % DOCX.");
            return;
        }
        if let Some(blip) = e.find("blip").or_else(|| e.find("imagedata")) {
            let id = blip.attr("embed").or_else(|| blip.attr("id")).unwrap_or("");
            if self.parts.external.iter().any(|x| x == id) {
                into.notes.push(comment("obrázek z internetu se nestahuje", id));
                self.warn("Obrázky odkazované z internetu se nestahují.");
                return;
            }
            if let Some(target) = self.parts.rels.get(id) {
                if self.in_footnote { self.warn("Obrázky v poznámkách pod čarou nejsou převedené."); return; }
                into.images.push(target.clone());
                return;
            }
        }
        if e.find("chart").is_some() || e.find("relIds").is_some() {
            into.notes.push(comment("graf nebo SmartArt (vložte jako obrázek)", &e.all_text()));
            self.warn("Grafy a SmartArt nejsou převedené; vložte je jako obrázek.");
            return;
        }
        into.notes.push(comment("objekt Wordu, který nejde převést", &e.all_text()));
    }
    fn heading_level(&self, p: &El) -> Option<u8> {
        let pr = p.child("pPr")?;
        if let Some(level) = pr.child("outlineLvl").and_then(|o| o.attr("val")).and_then(|v| v.parse::<u8>().ok()) {
            if level < 9 { return Some(level + 1); }
        }
        let style = pr.child("pStyle")?.attr("val")?;
        let (name, outline) = self.parts.styles.get(style).cloned().unwrap_or_default();
        if let Some(rest) = name.strip_prefix("heading ") { return rest.parse().ok(); }
        if let Some(level) = outline.filter(|l| *l <= 9) { return Some(level); }
        let id = style.to_lowercase();
        for prefix in ["heading", "nadpis"] {
            if let Some(n) = id.strip_prefix(prefix).and_then(|r| r.parse::<u8>().ok()) { return Some(n); }
        }
        None
    }
    fn style_name(&self, p: &El) -> String {
        let id = p.child("pPr").and_then(|pr| pr.child("pStyle")).and_then(|s| s.attr("val")).unwrap_or("");
        self.parts.styles.get(id).map(|s| s.0.clone()).unwrap_or_else(|| id.to_lowercase())
    }
    fn paragraph(&mut self, p: &El, out: &mut Vec<Block>) {
        let mut inline = Inline::default();
        self.runs(p, &mut inline);
        let text = inline.latex();
        let style = self.style_name(p);
        let num = p.child("pPr").and_then(|pr| pr.child("numPr"));
        if !text.is_empty() {
            if let Some(level) = self.heading_level(p) {
                let clean = text.replace("\\newline", " ");
                let clean = if clean.contains("\\footnote") { self.warn("Poznámky pod čarou v nadpisech jsou vynechané."); strip_footnotes(&clean) } else { clean };
                out.push(Block::Heading(level, clean));
                self.counts.headings += 1;
            } else if style == "title" || style == "subtitle" || style == "název" || style == "podtitul" {
                out.push(Block::Comment(comment("název dokumentu (titulní strana se vyplňuje v Údajích práce)", &p.all_text())));
            } else if style == "caption" || style == "titulek" || style.starts_with("caption") {
                out.push(Block::Caption(strip_label(&text)));
            } else if let Some(num) = num {
                let id = num.child("numId").and_then(|n| n.attr("val")).unwrap_or("0");
                let level = num.child("ilvl").and_then(|n| n.attr("val")).and_then(|v| v.parse::<u8>().ok()).unwrap_or(0).min(3);
                if id == "0" { out.push(Block::Para(text)); self.counts.paragraphs += 1; } else {
                    let bullet = self.parts.numbering.get(id).and_then(|l| l.get(&level)).copied().unwrap_or(true);
                    out.push(Block::Item { bullet, level, text });
                }
            } else {
                out.push(Block::Para(text));
                self.counts.paragraphs += 1;
            }
        }
        if !inline.images.is_empty() {
            self.counts.images += inline.images.len();
            out.push(Block::Figure(inline.images.clone()));
        }
        for note in inline.notes { out.push(Block::Comment(note)); self.counts.comments += 1; }
        if inline.page_break { out.push(Block::PageBreak); }
    }
    fn table(&mut self, t: &El, out: &mut Vec<Block>) {
        let mut rows = Vec::new();
        let mut merged = false;
        for tr in t.els().filter(|e| e.is("tr")) {
            let mut row = Vec::new();
            for tc in tr.els().filter(|e| e.is("tc")) {
                let pr = tc.child("tcPr");
                if pr.and_then(|p| p.child("gridSpan")).and_then(|g| g.attr("val")).is_some_and(|v| v != "1") || pr.and_then(|p| p.child("vMerge")).is_some() { merged = true; }
                if tc.find("tbl").is_some() { merged = true; }
                let mut cell = Vec::new();
                for p in tc.els().filter(|e| e.is("p")) {
                    let mut inline = Inline::default();
                    self.runs(p, &mut inline);
                    if !inline.images.is_empty() { self.warn("Obrázky v tabulkách nejsou převedené."); }
                    let text = inline.latex();
                    if !text.is_empty() { cell.push(text); }
                }
                row.push(cell.join(" \\newline "));
            }
            rows.push(row);
        }
        if rows.is_empty() { return; }
        let width = rows.iter().map(|r| r.len()).max().unwrap_or(0);
        if merged || width == 0 || rows.iter().any(|r| r.len() != width) {
            self.warn("Tabulky se sloučenými nebo vnořenými buňkami jsou jen jako komentář % DOCX.");
            out.push(Block::Comment("% DOCX: tabulka se sloučenými buňkami (převeďte ručně), řádky:".into()));
            for r in rows { out.push(Block::Comment(comment("řádek", &r.join(" | ")))); }
            self.counts.comments += 1;
            return;
        }
        self.counts.tables += 1;
        out.push(Block::Table(rows));
    }
    fn body(&mut self, body: &El, out: &mut Vec<Block>) {
        for e in body.els() {
            match local(&e.name) {
                "p" => self.paragraph(e, out),
                "tbl" => self.table(e, out),
                "sdt" => if let Some(c) = e.child("sdtContent") { self.body(c, out) },
                "customXml" | "ins" => self.body(e, out),
                "AlternateContent" => if let Some(c) = e.child("Choice").or_else(|| e.child("Fallback")) { self.body(c, out) },
                _ => {}
            }
        }
    }
}
impl Inline {
    /// Keeps the order of text and a footnote mark: nothing to do (pieces are already in order); kept for clarity.
    fn raw_flush(&mut self, _format: Format) {}
}
fn strip_footnotes(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("\\footnote{") {
        out.push_str(&rest[..at]);
        let mut depth = 0usize;
        let mut end = rest.len();
        for (i, c) in rest[at + 9..].char_indices() {
            match c { '{' => depth += 1, '}' => { depth -= 1; if depth == 0 { end = at + 9 + i + 1; break; } } _ => {} }
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}
/// "Obrázek 3: Název" → "Název": LaTeX numbers captions itself.
fn strip_label(text: &str) -> String {
    let t = text.trim();
    for word in ["Obrázek", "Tabulka", "Graf", "Figure", "Table", "Obr.", "Tab."] {
        if let Some(rest) = t.strip_prefix(word) {
            let rest = rest.trim_start();
            let digits = rest.chars().take_while(|c| c.is_ascii_digit() || *c == '.' || *c == '–' || *c == '-').count();
            if digits > 0 {
                let after: String = rest.chars().skip(digits).collect();
                let after = after.trim_start_matches([':', '.', ' ', '–', '-', '\u{a0}', '~']).trim();
                if !after.is_empty() { return after.to_string(); }
            }
        }
    }
    t.to_string()
}

/// The chapter text from the blocks; `pictures[i]` is where image i was saved (project-relative, with extension).
fn assemble(blocks: &[Block], pictures: &HashMap<String, String>, source_name: &str) -> String {
    let mut out = vec![
        format!("% Převedeno z Wordu ({}) nástrojem TUL Writer Hybrid Lab.", escape(source_name).replace('%', "")),
        "% Zkontrolujte text, obrázky, tabulky a místa označená % DOCX.".to_string(),
        String::new(),
    ];
    let mut lists: Vec<(bool, u8)> = Vec::new();
    let close = |lists: &mut Vec<(bool, u8)>, out: &mut Vec<String>, to: usize| {
        while lists.len() > to {
            let (bullet, level) = lists.pop().unwrap();
            out.push(format!("{}\\end{{{}}}", "  ".repeat(level as usize), if bullet { "itemize" } else { "enumerate" }));
        }
    };
    let mut used = vec![false; blocks.len()];
    for (i, b) in blocks.iter().enumerate() {
        if used[i] { continue; }
        if !matches!(b, Block::Item { .. }) { close(&mut lists, &mut out, 0); }
        // The caption right before (tables) or right after (figures, and tables without one before) belongs to it.
        let caption = |used: &mut Vec<bool>| -> Option<String> {
            if i > 0 && !used[i - 1] { if let Block::Caption(c) = &blocks[i - 1] { if out_has_caption_placeholder() { used[i - 1] = true; return Some(c.clone()); } } }
            if let Some(Block::Caption(c)) = blocks.get(i + 1) { used[i + 1] = true; return Some(c.clone()); }
            None
        };
        match b {
            Block::Para(t) => { out.push(t.clone()); out.push(String::new()); }
            Block::Heading(level, t) => {
                let cmd = match level { 1 => "chapter", 2 => "section", 3 => "subsection", _ => "subsubsection" };
                out.push(format!("\\{cmd}{{{t}}}"));
                out.push(String::new());
            }
            Block::Item { bullet, level, text } => {
                let depth = *level as usize + 1;
                while lists.len() > depth || lists.last().is_some_and(|l| lists.len() == depth && l.0 != *bullet) {
                    let to = lists.len() - 1;
                    close(&mut lists, &mut out, to);
                }
                while lists.len() < depth {
                    let l = lists.len() as u8;
                    out.push(format!("{}\\begin{{{}}}", "  ".repeat(l as usize), if *bullet { "itemize" } else { "enumerate" }));
                    lists.push((*bullet, l));
                }
                out.push(format!("{}\\item {}", "  ".repeat(depth), text));
                if !matches!(blocks.get(i + 1), Some(Block::Item { .. })) { close(&mut lists, &mut out, 0); out.push(String::new()); }
            }
            Block::Caption(c) => {
                // Taken by the table or figure after it, else an ordinary paragraph.
                if matches!(blocks.get(i + 1), Some(Block::Table(_)) | Some(Block::Figure(_))) { continue; }
                out.push(c.clone()); out.push(String::new());
            }
            Block::Table(rows) => {
                let before = if i > 0 && !used[i - 1] { if let Block::Caption(c) = &blocks[i - 1] { used[i - 1] = true; Some(c.clone()) } else { None } } else { None };
                let cap = before.or_else(|| caption(&mut used));
                let width = rows[0].len();
                out.push("\\begin{table}[htbp]".into());
                out.push("  \\centering".into());
                if let Some(c) = &cap { out.push(format!("  \\caption{{{c}}}")); }
                out.push(format!("  \\begin{{tabular}}{{|{}|}}", vec!["l"; width].join("|")));
                out.push("    \\hline".into());
                for r in rows { out.push(format!("    {} \\\\ \\hline", r.join(" & "))); }
                out.push("  \\end{tabular}".into());
                out.push("\\end{table}".into());
                out.push(String::new());
            }
            Block::Figure(images) => {
                let before = if i > 0 && !used[i - 1] { if let Block::Caption(c) = &blocks[i - 1] { used[i - 1] = true; Some(c.clone()) } else { None } } else { None };
                let cap = caption(&mut used).or(before);
                for (n, img) in images.iter().enumerate() {
                    let Some(path) = pictures.get(img) else { out.push(comment("obrázek, který nejde převést", img)); continue };
                    out.push("\\begin{figure}[htbp]".into());
                    out.push("  \\centering".into());
                    out.push(format!("  \\includegraphics[width=0.8\\linewidth]{{{path}}}"));
                    if n + 1 == images.len() { if let Some(c) = &cap { out.push(format!("  \\caption{{{c}}}")); } }
                    out.push("\\end{figure}".into());
                    out.push(String::new());
                }
            }
            Block::Comment(c) => out.push(c.clone()),
            Block::PageBreak => { out.push("\\clearpage".into()); out.push(String::new()); }
        }
    }
    close(&mut lists, &mut out, 0);
    while out.last().is_some_and(|l| l.is_empty()) { out.pop(); }
    out.join("\n") + "\n"
}
fn out_has_caption_placeholder() -> bool { true }

// ---------- reading the archive ----------
fn part(zip: &mut zip::ZipArchive<std::io::Cursor<Vec<u8>>>, name: &str, limit: u64, total: &mut u64) -> Result<Option<Vec<u8>>, String> {
    let mut file = match zip.by_name(name) {
        Ok(f) => f,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(e) => return Err(format!("Soubor .docx je poškozený: {e}")),
    };
    if file.size() > limit {
        return Err(format!("Část {name} je příliš velká."));
    }
    let mut data = Vec::new();
    (&mut file).take(limit + 1).read_to_end(&mut data).map_err(|e| format!("Soubor .docx nejde přečíst: {e}"))?;
    if data.len() as u64 > limit {
        return Err(format!("Část {name} je příliš velká."));
    }
    *total += data.len() as u64;
    if *total > MAX_TOTAL {
        return Err("Soubor .docx je po rozbalení příliš velký.".into());
    }
    Ok(Some(data))
}
fn xml_part(zip: &mut zip::ZipArchive<std::io::Cursor<Vec<u8>>>, name: &str, total: &mut u64) -> Result<Option<El>, String> {
    match part(zip, name, MAX_PART, total)? {
        None => Ok(None),
        Some(data) => {
            let text = String::from_utf8(data).map_err(|_| format!("Část {name} není v UTF-8."))?;
            Ok(Some(parse_xml(&text).map_err(|e| format!("{name}: {e}"))?))
        }
    }
}
/// `media/image1.png` relative to word/ → the archive name; anything leaving word/ is refused.
fn media_name(target: &str) -> Option<String> {
    let t = target.trim_start_matches('/');
    let t = t.strip_prefix("word/").unwrap_or(t);
    if t.split('/').any(|s| s == ".." || s.is_empty()) || t.contains('\\') { return None; }
    Some(format!("word/{t}"))
}
fn picture_kind(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") { Some("png") } else if data.starts_with(&[0xff, 0xd8, 0xff]) { Some("jpg") } else { None }
}

#[derive(Debug)]
pub(crate) struct Converted { pub latex: String, pub images: Vec<(String, Vec<u8>)>, pub warnings: Vec<String>, pub counts: Counts }

/// The whole conversion without touching the disk: `name_for(kind)` gives the project path of the next picture.
pub(crate) fn convert(docx: Vec<u8>, source_name: &str, mut name_for: impl FnMut(&str) -> Result<String, String>) -> Result<Converted, String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(docx)).map_err(|_| "Soubor není dokument Wordu (.docx).".to_string())?;
    if zip.len() > 5000 { return Err("Soubor .docx má příliš mnoho částí.".into()); }
    let mut total = 0u64;
    let document = xml_part(&mut zip, "word/document.xml", &mut total)?.ok_or("Soubor není dokument Wordu (.docx): chybí word/document.xml.")?;
    let styles = xml_part(&mut zip, "word/styles.xml", &mut total)?;
    let numbering = xml_part(&mut zip, "word/numbering.xml", &mut total)?;
    let rels = xml_part(&mut zip, "word/_rels/document.xml.rels", &mut total)?;
    let footnotes = xml_part(&mut zip, "word/footnotes.xml", &mut total)?;
    let parts = read_parts(styles.as_ref(), numbering.as_ref(), rels.as_ref(), footnotes.as_ref());
    let body = document.child("body").ok_or("Dokument Wordu nemá tělo (w:body).")?;
    let mut c = Converter { parts: &parts, warnings: Vec::new(), images: Vec::new(), counts: Counts::default(), in_footnote: false };
    let mut blocks = Vec::new();
    c.body(body, &mut blocks);
    if zip.index_for_name("word/vbaProject.bin").is_some() { c.warn("Makra dokumentu se nepřevádějí ani nespouštějí."); }
    let mut pictures = HashMap::new();
    let mut images = Vec::new();
    for b in &blocks {
        let Block::Figure(list) = b else { continue };
        for target in list {
            if pictures.contains_key(target) { continue; }
            if images.len() >= MAX_IMAGES { c.warn("Obrázků je příliš mnoho; další nejsou převedené."); break; }
            let Some(name) = media_name(target) else { c.warn("Obrázek mimo dokument není převedený."); continue };
            let Some(data) = part(&mut zip, &name, MAX_IMAGE, &mut total)? else { c.warn("Některý obrázek v dokumentu chybí."); continue };
            let Some(kind) = picture_kind(&data) else { c.warn("Obrázky jiné než PNG a JPEG (EMF, WMF, GIF…) nejsou převedené."); continue };
            let path = name_for(kind)?;
            pictures.insert(target.clone(), path.clone());
            images.push((path, data));
        }
    }
    let latex = assemble(&blocks, &pictures, source_name);
    let mut counts = c.counts.clone();
    counts.lists = blocks.iter().enumerate().filter(|(i, b)| matches!(b, Block::Item { .. }) && (*i == 0 || !matches!(blocks[i - 1], Block::Item { .. }))).count();
    counts.images = images.len();
    Ok(Converted { latex, images, warnings: c.warnings, counts })
}

#[derive(serde::Serialize, Debug)]
pub(crate) struct DocxImport { pub rel: String, pub images: Vec<String>, pub warnings: Vec<String>, pub counts: Counts }

/// A free project path `dir/stem.ext`, `dir/stem-2.ext`, … (also not among `taken`).
fn free(root: &str, dir: &str, stem: &str, ext: &str, taken: &[String]) -> Result<String, String> {
    for n in 1..10000 {
        let rel = if n == 1 { format!("{dir}/{stem}.{ext}") } else { format!("{dir}/{stem}-{n}.{ext}") };
        if !taken.contains(&rel) && !crate::resolve(root, &rel)?.exists() { return Ok(rel); }
    }
    Err("Nenašel jsem volné jméno souboru.".into())
}
fn write_new(root: &str, rel: &str, data: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let path = crate::resolve(root, rel)?;
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| format!("{rel}: {e}"))?;
    f.write_all(data).map_err(|e| format!("{rel}: {e}"))
}

/// Reads the .docx, writes `kapitoly/z-wordu.tex` (or the next free name) and its pictures into `obrazky/`.
/// Nothing existing is overwritten; main.tex is not touched here (the window adds the \input line, undoably).
#[tauri::command]
pub(crate) fn docx_import(root: String, docx: String) -> Result<DocxImport, String> {
    let path = Path::new(&docx);
    if path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()) != Some("docx".into()) {
        return Err("Vyberte dokument Wordu s příponou .docx.".into());
    }
    let meta = std::fs::metadata(path).map_err(|e| format!("Soubor nejde otevřít: {e}"))?;
    if !meta.is_file() { return Err("Vyberte soubor .docx.".into()); }
    if meta.len() > MAX_DOCX { return Err("Soubor .docx je větší než 50 MB.".into()); }
    let data = std::fs::read(path).map_err(|e| format!("Soubor nejde přečíst: {e}"))?;
    let root_dir = Path::new(&root);
    if !root_dir.is_dir() { return Err("Projekt není otevřený.".into()); }
    let mut taken = Vec::new();
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let converted = convert(data, &name, |kind| {
        let rel = free(&root, "obrazky", "z-wordu", kind, &taken)?;
        taken.push(rel.clone());
        Ok(rel)
    })?;
    let rel = free(&root, "kapitoly", "z-wordu", "tex", &[])?;
    let mut written = Vec::new();
    for (img, bytes) in &converted.images {
        write_new(&root, img, bytes)?;
        written.push(img.clone());
    }
    write_new(&root, &rel, converted.latex.as_bytes())?;
    Ok(DocxImport { rel, images: written, warnings: converted.warnings, counts: converted.counts })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const W: &str = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math""#;
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89\0\0\0\rIDATx\x9cc\xf8\xff\xff?\0\x05\xfe\x02\xfe\xa7\x35\x81\x84\0\0\0\0IEND\xaeB`\x82";

    fn docx(body: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut out);
            let opt = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            let doc = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>{body}<w:sectPr/></w:body></w:document>"#);
            let styles = format!(r#"<w:styles {W}><w:style w:type="paragraph" w:styleId="Nadpis1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Nadpis2"><w:name w:val="heading 2"/></w:style><w:style w:type="paragraph" w:styleId="Titulek"><w:name w:val="caption"/></w:style><w:style w:type="paragraph" w:styleId="Nzev"><w:name w:val="Title"/></w:style></w:styles>"#);
            let numbering = format!(r#"<w:numbering {W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>"#);
            let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="image" Target="media/image1.png"/><Relationship Id="rId6" Type="image" Target="../../tajne.png"/><Relationship Id="rId7" Type="image" Target="https://example.invalid/a.png" TargetMode="External"/></Relationships>"#;
            let notes = format!(r#"<w:footnotes {W}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="1"><w:p><w:r><w:t>Zdroj: měření 50 %.</w:t></w:r></w:p></w:footnote></w:footnotes>"#);
            for (name, data) in [("word/document.xml", doc.as_bytes()), ("word/styles.xml", styles.as_bytes()), ("word/numbering.xml", numbering.as_bytes()),
                ("word/_rels/document.xml.rels", rels.as_bytes()), ("word/footnotes.xml", notes.as_bytes()), ("word/media/image1.png", PNG)].into_iter().chain(extra.iter().copied()) {
                z.start_file(name, opt).unwrap();
                z.write_all(data).unwrap();
            }
            z.finish().unwrap();
        }
        out.into_inner()
    }
    fn run(body: &str) -> Converted {
        let mut n = 0;
        convert(docx(body, &[]), "Moje práce.docx", |kind| { n += 1; Ok(format!("obrazky/z-wordu-{n}.{kind}")) }).unwrap()
    }
    const P: fn(&str) -> String = |t| format!("<w:p><w:r><w:t xml:space=\"preserve\">{t}</w:t></w:r></w:p>");

    #[test]
    fn xml_reader_reads_entities_cdata_and_refuses_a_dtd() {
        let e = parse_xml(r#"<?xml version="1.0"?><!-- c --><a x="1 &amp; 2" y='&lt;b&gt;'><b>T&#x159;i &#345; <![CDATA[<raw>]]></b><c/></a>"#).unwrap();
        assert_eq!(e.attr("x"), Some("1 & 2"));
        assert_eq!(e.attr("y"), Some("<b>"));
        assert_eq!(e.child("b").unwrap().text(), "Tři ř <raw>");
        assert!(e.child("c").is_some());
        assert!(parse_xml(r#"<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>"#).is_err());
        assert!(parse_xml("<a><b></a></b>").is_err());
        assert!(parse_xml("<a>&bogus;</a>").is_err());
        assert!(parse_xml("<a>").is_err());
    }

    #[test]
    fn headings_formats_escapes_and_footnotes() {
        let body = format!(concat!(
            r#"<w:p><w:pPr><w:pStyle w:val="Nzev"/></w:pPr><w:r><w:t>Název práce</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:pStyle w:val="Nadpis1"/></w:pPr><w:r><w:t>Úvod</w:t></w:r></w:p>"#,
            r#"<w:p><w:r><w:t xml:space="preserve">Text </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>tučně</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> dál</w:t></w:r><w:r><w:t xml:space="preserve"> a </w:t></w:r><w:r><w:rPr><w:i/><w:b w:val="0"/></w:rPr><w:t>kurzíva</w:t></w:r><w:r><w:t>, H</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="subscript"/></w:rPr><w:t>2</w:t></w:r><w:r><w:t>O a 100 % _ $ # &amp; {{x}} ~ ^ \ konec</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:t>.</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:pStyle w:val="Nadpis2"/></w:pPr><w:r><w:t>Cíl</w:t></w:r></w:p>"#,
            "{}"), P("Druhý odstavec."));
        let c = run(&body);
        let want = concat!(
            "% DOCX: název dokumentu (titulní strana se vyplňuje v Údajích práce): Název práce\n",
            "\\chapter{Úvod}\n\n",
            "Text \\textbf{tučně dál} a \\textit{kurzíva}, H\\textsubscript{2}O a 100 \\% \\_ \\$ \\# \\& \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{} konec\\footnote{Zdroj: měření 50 \\%.}.\n\n",
            "\\section{Cíl}\n\n",
            "Druhý odstavec.\n");
        assert!(c.latex.ends_with(want), "{}", c.latex);
        assert!(c.latex.starts_with("% Převedeno z Wordu (Moje práce.docx)"));
        assert_eq!((c.counts.headings, c.counts.paragraphs, c.counts.footnotes), (2, 2, 1));
    }

    #[test]
    fn lists_nest_and_change_kind() {
        let item = |num: &str, lvl: &str, t: &str| format!(r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="{lvl}"/><w:numId w:val="{num}"/></w:numPr></w:pPr><w:r><w:t>{t}</w:t></w:r></w:p>"#);
        let body = [item("1", "0", "a"), item("1", "1", "a1"), item("1", "1", "a2"), item("1", "0", "b"), P("Mezi."), item("2", "0", "jedna"), item("2", "0", "dva")].concat();
        let c = run(&body);
        assert!(c.latex.contains(concat!("\\begin{itemize}\n  \\item a\n  \\begin{enumerate}\n    \\item a1\n    \\item a2\n  \\end{enumerate}\n  \\item b\n\\end{itemize}\n\n",
            "Mezi.\n\n\\begin{enumerate}\n  \\item jedna\n  \\item dva\n\\end{enumerate}\n")), "{}", c.latex);
        assert_eq!(c.counts.lists, 2);
    }

    #[test]
    fn tables_figures_and_captions() {
        let cell = |t: &str| format!("<w:tc><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>");
        let caption = |t: &str| format!(r#"<w:p><w:pPr><w:pStyle w:val="Titulek"/></w:pPr><w:r><w:t>{t}</w:t></w:r></w:p>"#);
        let image = r#"<w:p><w:r><w:drawing><wp:inline xmlns:wp="x"><a:graphic><a:graphicData><pic:pic xmlns:pic="y"><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#;
        let body = [caption("Tabulka 1: Hodnoty"), format!("<w:tbl><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr></w:tbl>", cell("A"), cell("B"), cell("1 %"), cell("2")),
            image.to_string(), caption("Obrázek 1 – Graf průběhu"),
            format!(r#"<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Spojené</w:t></w:r></w:p></w:tc></w:tr><w:tr>{}{}</w:tr></w:tbl>"#, cell("x"), cell("y"))].concat();
        let c = run(&body);
        assert!(c.latex.contains("\\begin{table}[htbp]\n  \\centering\n  \\caption{Hodnoty}\n  \\begin{tabular}{|l|l|}\n    \\hline\n    A & B \\\\ \\hline\n    1 \\% & 2 \\\\ \\hline\n  \\end{tabular}\n\\end{table}\n"), "{}", c.latex);
        assert!(c.latex.contains("\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{obrazky/z-wordu-1.png}\n  \\caption{Graf průběhu}\n\\end{figure}\n"), "{}", c.latex);
        assert!(c.latex.contains("% DOCX: tabulka se sloučenými buňkami (převeďte ručně), řádky:\n% DOCX: řádek: Spojené\n% DOCX: řádek: x | y\n"), "{}", c.latex);
        assert_eq!(c.images.len(), 1);
        assert_eq!(c.images[0].0, "obrazky/z-wordu-1.png");
        assert_eq!((c.counts.tables, c.counts.images), (1, 1));
    }

    #[test]
    fn what_is_not_converted_stays_as_a_comment_and_nothing_leaves_the_document() {
        let body = concat!(
            r#"<w:p><w:r><w:t xml:space="preserve">Vzorec </w:t></w:r><m:oMath><m:r><m:t>E=mc²</m:t></m:r></m:oMath><w:r><w:t xml:space="preserve"> platí.</w:t></w:r></w:p>"#,
            r#"<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> CITATION Nov20 \l 1029 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>(Novák, 2020)</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>"#,
            r#"<w:p><w:ins><w:r><w:t>Nové</w:t></w:r></w:ins><w:del><w:r><w:delText>Staré</w:delText></w:r></w:del></w:p>"#,
            r#"<w:p><w:r><w:drawing><a:blip r:embed="rId6"/></w:drawing></w:r><w:r><w:drawing><a:blip r:embed="rId7"/></w:drawing></w:r></w:p>"#,
            r#"<w:p><w:r><w:pict><v:shape xmlns:v="v"><v:textbox><w:txbxContent><w:p><w:r><w:t>V rámečku</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>"#);
        let c = run(body);
        assert!(c.latex.contains("Vzorec [rovnice] platí.\n\n% DOCX: rovnice (převeďte ručně): E=mc²\n"), "{}", c.latex);
        assert!(c.latex.contains("(Novák, 2020)\n") && !c.latex.contains("CITATION"), "{}", c.latex);
        assert!(c.latex.contains("Nové\n") && !c.latex.contains("Staré"));
        assert!(c.latex.contains("% DOCX: obrázek z internetu se nestahuje: rId7"));
        assert!(c.latex.contains("% DOCX: textové pole: V rámečku"));
        assert!(c.images.is_empty(), "the picture outside word/ is never read");
        assert!(c.warnings.iter().any(|w| w.contains("Rovnice")) && c.warnings.iter().any(|w| w.contains("Citace")));
    }

    #[test]
    fn a_broken_or_foreign_file_is_refused() {
        assert!(convert(b"not a zip".to_vec(), "x.docx", |_| Ok(String::new())).is_err());
        let mut out = std::io::Cursor::new(Vec::new());
        { let mut z = zip::ZipWriter::new(&mut out); z.start_file("a.txt", zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(b"x").unwrap(); z.finish().unwrap(); }
        assert!(convert(out.into_inner(), "x.docx", |_| Ok(String::new())).unwrap_err().contains("word/document.xml"));
        assert_eq!(media_name("media/a.png").as_deref(), Some("word/media/a.png"));
        assert_eq!(media_name("../x.png"), None);
        assert_eq!(strip_label("Obrázek 12: Graf"), "Graf");
        assert_eq!(strip_label("Tabulka 3.1 – Hodnoty"), "Hodnoty");
        assert_eq!(strip_label("Obyčejný text"), "Obyčejný text");
    }

    #[test]
    fn the_command_writes_new_files_only() {
        let dir = std::env::temp_dir().join(format!("docx-import-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("obrazky")).unwrap();
        std::fs::write(dir.join("obrazky/z-wordu.png"), b"existing").unwrap();
        let file = dir.join("vstup.docx");
        let image = r#"<w:p><w:r><w:drawing><a:blip r:embed="rId5"/></w:drawing></w:r></w:p>"#;
        std::fs::write(&file, docx(&[P("Ahoj."), image.to_string()].concat(), &[])).unwrap();
        let root = dir.to_string_lossy().to_string();
        let first = docx_import(root.clone(), file.to_string_lossy().to_string()).unwrap();
        assert_eq!(first.rel, "kapitoly/z-wordu.tex");
        assert_eq!(first.images, ["obrazky/z-wordu-2.png"]);
        assert_eq!(std::fs::read(dir.join("obrazky/z-wordu.png")).unwrap(), b"existing");
        let again = docx_import(root.clone(), file.to_string_lossy().to_string()).unwrap();
        assert_eq!(again.rel, "kapitoly/z-wordu-2.tex");
        assert!(std::fs::read_to_string(dir.join("kapitoly/z-wordu-2.tex")).unwrap().contains("obrazky/z-wordu-3.png"));
        assert!(docx_import(root, dir.join("x.txt").to_string_lossy().to_string()).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
