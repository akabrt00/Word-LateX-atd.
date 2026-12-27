// WORD-WYSIWYG-001: values and units of the siunitx package as the PDF prints them (\SI, \qty, \num, \ang, \SIrange…).
// Pure and for showing only: the source stays. Every rule here was compared with TeX Live 2025 (siunitx 3.4); whatever is not
// certain (an unknown unit, option or number) gives null, and the page shows the command as it is written, never a bare number.

/** A piece of the printed value: letters of a number or a unit, a raised number, words between two values, `\,`, the space of × and ±. */
type Part = { kind: "num" | "unit" | "sup" | "word" | "thin" | "med"; text: string };
type Options = Map<string, string>;
type Unit = { symbol: string; power: number; per: boolean };

const NAMES = "SIrange|SIlist|SI|si|qtyrange|qtylist|qtyproduct|qty|numrange|numlist|numproduct|num|unit|ang|complexnum|complexqty";
const COMMAND = new RegExp(`\\\\(${NAMES})(?![A-Za-z@])`, "gu");
/** How many arguments in braces a command has; the others of the package are shown as they are written. */
const ARGS: Record<string, number> = { SI: 2, qty: 2, si: 1, unit: 1, num: 1, ang: 1, SIrange: 3, qtyrange: 3, SIlist: 2, qtylist: 2, numrange: 2, numlist: 1 };

const list = (text: string) => Object.fromEntries(text.trim().split(/\s+/u).map(pair => pair.split("=")));
const PREFIXES: Record<string, string> = list("quecto=q ronto=r yocto=y zepto=z atto=a femto=f pico=p nano=n micro=µ milli=m centi=c deci=d deca=da deka=da hecto=h kilo=k mega=M giga=G tera=T peta=P exa=E zetta=Z yotta=Y ronna=R quetta=Q kibi=Ki mebi=Mi gibi=Gi tebi=Ti pebi=Pi exbi=Ei zebi=Zi yobi=Yi");
const UNITS: Record<string, string> = { percent: "%", ...list(`metre=m meter=m mole=mol second=s ampere=A kelvin=K candela=cd gram=g becquerel=Bq coulomb=C farad=F gray=Gy hertz=Hz henry=H joule=J katal=kat
  lumen=lm lux=lx newton=N ohm=Ω pascal=Pa radian=rad siemens=S sievert=Sv steradian=sr tesla=T volt=V watt=W weber=Wb astronomicalunit=au bel=B dalton=Da day=d electronvolt=eV hectare=ha hour=h litre=L liter=L
  minute=min neper=Np tonne=t arcminute=′ arcsecond=″ degree=° degreeCelsius=°C celsius=°C bit=bit byte=B bar=bar angstrom=Å atomicmassunit=u mmHg=mmHg knot=kn`) };
/** Names that already have their prefix; `\kilo\kg` is an error. */
const SHORT: Record<string, string> = { ...list(`kilogram=kg decibel=dB dB=dB kWh=kWh pA=pA nA=nA uA=µA mA=mA kA=kA mHz=mHz kHz=kHz MHz=MHz GHz=GHz THz=THz fmol=fmol pmol=pmol nmol=nmol umol=µmol mmol=mmol kmol=kmol
  pV=pV nV=nV uV=µV mV=mV kV=kV hl=hL hL=hL ml=mL mL=mL ul=µL uL=µL fg=fg pg=pg ng=ng ug=µg mg=mg kg=kg nW=nW uW=µW mW=mW kW=kW MW=MW GW=GW uJ=µJ mJ=mJ kJ=kJ meV=meV keV=keV MeV=MeV GeV=GeV TeV=TeV
  pm=pm nm=nm um=µm mm=mm cm=cm dm=dm km=km fF=fF pF=pF nF=nF uF=µF mF=mF fH=fH pH=pH nH=nH uH=µH mH=mH nC=nC uC=µC mC=mC uT=µT mT=mT mN=mN kN=kN MN=MN kPa=kPa MPa=MPa GPa=GPa mohm=mΩ kohm=kΩ Mohm=MΩ
  as=as fs=fs ps=ps ns=ns us=µs ms=ms`), ...list("A=A Hz=Hz mol=mol V=V l=L L=L g=g W=W J=J eV=eV m=m K=K F=F H=H C=C T=T N=N Pa=Pa s=s") };

// ------------------------------------------------------------------------------------------------ settings of the paper
const LOCALES: Record<string, [string, string, string]> = { UK: [".", "\\times", "\\,"], US: [".", "\\times", "\\,"], SI: [",", "\\times", "\\,"], BR: [",", "\\times", "\\,"], FR: [",", "\\times", "\\,"],
  IT: [",", "\\times", "\\,"], DE: [",", "\\cdot", "\\,"], PL: [",", "\\cdot", "\\cdot"], ZA: [",", "\\times", "\\cdot"] };
/** Options that change only colours, fonts, columns of tables or what may be typed; they do not change what is printed here. */
const NEUTRAL = /^(?:detect-|table-|text-|math-|reset-|propagate-|product-|complex-|allow-.*breaks$|(?:number-|unit-)?(?:color|mode)$|free-standing-units$|overwrite-|use-xspace$|space-before-unit$|unit-optional-argument$|binary-units$|abbreviations$)/u;
const HANDLED = new Set(["output-decimal-marker", "exponent-product", "inter-unit-product", "per-mode", "group-separator", "group-digits", "group-minimum-digits", "range-phrase", "range-units", "list-separator",
  "list-final-separator", "list-pair-separator", "list-units", "quantity-product", "uncertainty"]);
const UNKNOWN = "?";

/** `key=value` pairs; a value in braces loses one pair of them, as TeX does it. */
function optionsOf(text: string): [string, string][] {
  const out: [string, string][] = [];
  let depth = 0, from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (text[i] === "{") depth++; else if (text[i] === "}") depth--;
    if (i < text.length && (text[i] !== "," || depth)) continue;
    const item = text.slice(from, i), at = item.indexOf("="), value = at < 0 ? "true" : item.slice(at + 1).trim();
    from = i + 1;
    if (item.trim()) out.push([(at < 0 ? item : item.slice(0, at)).trim(), balancedAt(value, 0) === value.length ? value.slice(1, -1) : value]);
  }
  return out;
}
function apply(to: Options, text: string): Options {
  for (const [key, value] of optionsOf(text)) {
    if (key === "locale") {
      const own = LOCALES[value];
      if (own) { to.set("output-decimal-marker", own[0]); to.set("exponent-product", own[1]); to.set("inter-unit-product", own[2]); } else to.set(UNKNOWN, key);
    } else if (key === "separate-uncertainty") to.set("uncertainty", value === "true" ? "separate" : "compact");
    else if (key === "uncertainty-mode") to.set("uncertainty", value);
    else if (key === "number-unit-product" || key === "number-unit-separator") to.set("quantity-product", value);
    else if (key === "group-four-digits") to.set("group-minimum-digits", value === "true" ? "4" : "5");
    else if (HANDLED.has(key)) to.set(key, value);
    else if ((key === "round-mode" && value === "none") || (key === "exponent-mode" && value === "input") || (key === "parse-numbers" || key === "parse-units") && value === "true") continue;
    else if (!NEUTRAL.test(key)) to.set(UNKNOWN, key);
  }
  return to;
}
let setup: Options = new Map(), own = new Map<string, string>(), foreign = new Set<string>(), seen = "";
/** Grows when the settings change: what was measured with the old ones is no longer true. */
export let unitsVersion = 0;
/** Reads \sisetup, the units and the language of the paper from its files. A setting written twice in different ways is not certain. */
export function setUnits(texts: readonly string[]) {
  const all = texts.map(t => t.replace(/(^|[^\\])%[^\n]*/gu, "$1")).join("\n");
  const found: string[] = [], next: Options = new Map(), language = languageOf(all);
  for (const m of all.matchAll(/\\sisetup\s*(?=\{)/gu)) { const at = m.index + m[0].length, end = balancedAt(all, at); if (end > 0) found.push(all.slice(at + 1, end - 1)); }
  for (const m of all.matchAll(/\\usepackage\s*\[([^\]]*)\]\s*\{siunitx\}|\\PassOptionsToPackage\s*\{([^{}]*)\}\s*\{siunitx\}/gu)) found.unshift(m[1] ?? m[2]);
  for (const one of found) for (const [key, value] of apply(new Map(), one)) next.set(key, next.has(key) && next.get(key) !== value ? "\\?" : value);
  // A text alone (without the file with \documentclass) does not say how the paper is set.
  if (!/\\documentclass/u.test(all)) next.set(UNKNOWN, "");
  if (!next.has("range-phrase")) next.set("range-phrase", language);
  const units = new Map<string, string>(), others = new Set<string>();
  for (const m of all.matchAll(/\\DeclareSIUnit\s*(\[[^\]]*\])?\s*(?:\{\s*\\([A-Za-z]+)\s*\}|\\([A-Za-z]+))\s*(?=\{)/gu)) { const at = m.index + m[0].length, end = balancedAt(all, at); units.set(m[2] ?? m[3], m[1] || end < 0 ? "\\?" : all.slice(at + 1, end - 1).trim()); }
  // \qty of the physics package, or a command of the author with such a name, is something else.
  if (/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^{}]*\bphysics\b[^{}]*\}/u.test(all)) others.add("qty");
  for (const m of all.matchAll(new RegExp(`\\\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand|[gex]?def|let)\\*?\\s*\\{?\\s*\\\\(${NAMES})(?![A-Za-z@])`, "gu"))) others.add(m[1]);
  const now = JSON.stringify([[...next], [...units], [...others]]);
  if (now === seen) return;
  seen = now; setup = next; own = units; foreign = others; unitsVersion++;
}
/** What stands between the two values of a range. siunitx has no Czech, Slovak or German (new spelling) word and prints the name of the missing one. */
function languageOf(all: string): string {
  const babel = [...all.matchAll(/\\usepackage\s*\[([^\]]*)\]\s*\{[^{}]*\bbabel\b[^{}]*\}/gu)].map(m => m[1]).join(","), poly = /\\set(?:default|main)language\s*(?:\[[^\]]*\])?\s*\{(\w+)\}/u.exec(all)?.[1];
  const plain = babel.replace(/\{[^{}]*\}/gu, ""), language = poly ?? /\bmain\s*=\s*(\w+)/u.exec(plain)?.[1] ?? plain.split(",").map(x => x.trim()).filter(x => /^[a-z]+$/u.test(x)).pop();
  if (language === undefined) return /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\b(?:babel|polyglossia)\b/u.test(all) ? "\\?" : " to ";
  return /^(?:english|american|USenglish|british|UKenglish)$/u.test(language) ? " to " : /^(?:czech|slovak|ngerman)$/u.test(language) ? " to (numerical range) " : "\\?";
}
/** End of the group that starts at `at`, or -1. */
function balancedAt(text: string, at: number): number {
  if (text[at] !== "{") return -1;
  for (let i = at, depth = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && !--depth) return i + 1;
  }
  return -1;
}

// ------------------------------------------------------------------------------------------------ one command
/** A sign or words from the settings: null when there is a command in it that is not known. */
function phrase(value: string | undefined, fallback: Part[]): Part[] | null {
  if (value === undefined) return fallback;
  let text = value.replace(/\\ensuremath\s*(?=\{)/gu, "").replace(/\\(?:text|textnormal|textrm|mathrm|mbox)\s*(?=\{)/gu, "").replace(/\\(?:space(?![A-Za-z])| )/gu, " ").replace(/~/gu, "\u00a0")
    .replace(/\\textendash(?![A-Za-z])\s*|---?/gu, m => m === "---" ? "\u2014" : "\u2013").replace(/\\(?:ldots|dots)(?![A-Za-z])\s*/gu, "…");
  text = text.replace(/(\s*)\\(cdot|times)(?![A-Za-z])(\s*)/gu, (_, _a, name) => name === "cdot" ? "\u205f·\u205f" : "\u205f×\u205f").replace(/\{\}/gu, "").replace(/\\[,:;>]/gu, m => m === "\\," ? "\u202f" : m).replace(/[{}]/gu, "");
  if (/[\\$^_&#]/u.test(text)) return null;
  return text.split(/([\u202f\u205f])/u).filter(Boolean).map((t): Part => t === "\u202f" ? THIN : t === "\u205f" ? MED : { kind: "word", text: t });
}
const THIN: Part = { kind: "thin", text: "" }, MED: Part = { kind: "med", text: "" };
const num = (text: string): Part => ({ kind: "num", text }), word = (text: string): Part => ({ kind: "word", text });
const minus = (n: string | number) => String(n).replace("-", "\u2212");

function digits(whole: string, part: string | undefined, o: Options): Part[] | null {
  const marker = (o.get("output-decimal-marker") ?? ".").replace(/^\{(.)\}$/u, "$1"), how = o.get("group-digits") ?? "all", least = Number(o.get("group-minimum-digits") ?? 5), gap = phrase(o.get("group-separator"), [THIN]);
  if (!/^[.,]$/u.test(marker) || !/^(?:all|true|false|none|integer|decimal)$/u.test(how) || !(least >= 4) || !gap) return null;
  const out: Part[] = [], groups = (all: string[]) => all.forEach((g, i) => { if (i) out.push(...gap); out.push(num(g)); });
  groups(/^(?:all|true|integer)$/u.test(how) && whole.length >= least ? whole.split(/(?=(?:\d{3})+$)/u) : [whole]);
  if (part) { out.push(num(marker)); groups(/^(?:all|true|decimal)$/u.test(how) && part.length >= least ? part.match(/\d{1,3}/gu)! : [part]); }
  return out;
}
/** A number as siunitx reads it; `unit`: a value with a separate uncertainty stands in brackets then. */
function number(text: string, o: Options, unit = false): Part[] | null {
  const m = /^([+-]?)(\d*)(?:[.,](\d*))?(?:\((\d+)\)|(?:\+-|\\pm)(\d*)(?:[.,](\d*))?)?(?:[eEdD]([+-]?\d+))?$/u.exec(text.replace(/\\,|\s+/gu, "").replace(/\u2212/gu, "-"));
  if (!m) return null;
  const [, sign, first, part, short, wide, wider, power] = m, bare = !first && !part, whole = first.replace(/^0+(?=\d)/u, "") || "0", out: Part[] = [];
  const zero = !bare && !/[1-9]/u.test(whole + (part ?? ""));
  if (bare && (power === undefined || short || wide !== undefined) || zero && sign === "-" && part) return null;
  if (sign === "-" && !zero) out.push(num("\u2212"));
  if (!bare) { const own = digits(whole, part, o); if (!own) return null; out.push(...own); }
  let brackets = false;
  if (short !== undefined || wide !== undefined) {
    const mode = o.get("uncertainty") ?? "compact", places = part?.length ?? 0;
    let error = short ?? (wide + (wider ?? "")).replace(/^0+(?=\d)/u, "");
    // Only what was seen in a PDF: as many decimal places as the number has, and nothing before them.
    if (error.length > 4 || /^0/u.test(error) || !error || short === undefined && ((wider ?? "").length !== places || places && Number(wide || 0) > 0)) return null;
    if (mode === "compact") out.push(num(`(${error})`));
    else if (mode === "separate") {
      error = error.padStart(places + 1, "0");
      const shown = digits(error.slice(0, error.length - places), places ? error.slice(-places) : undefined, o);
      if (!shown) return null;
      out.push(MED, num("±"), MED, ...shown);
      brackets = unit || power !== undefined && Number(power) !== 0;
    } else return null;
  }
  if (brackets) { out.unshift(num("(")); out.push(num(")")); }
  if (power !== undefined && Number(power)) {
    if (!bare) { const by = phrase(o.get("exponent-product"), [MED, word("×"), MED]); if (!by) return null; out.push(...by); }
    out.push(num("10"), { kind: "sup", text: minus(Number(power)) });
  } else if (bare) return null;
  return out;
}

/** The units of a list of commands (`\milli\ampere`), or null when anything else is written there. */
function macros(source: string, deep = 0): Unit[] | null {
  const out: Unit[] = [];
  let at = 0, per = false, prefix = "", before = 0;
  while (at < source.length) {
    const m = /^(?:\s+|\{\}|\\([A-Za-z]+)\s*)/u.exec(source.slice(at));
    if (!m) return null;
    at += m[0].length;
    const name = m[1];
    if (!name) continue;
    const last = out[out.length - 1];
    if (name === "tothe" || name === "raiseto") {
      const n = /^\{\s*(\d+)\s*\}/u.exec(source.slice(at));
      if (!n || prefix) return null;
      at += n[0].length;
      if (name === "raiseto") { if (before) return null; before = Number(n[1]); } else { if (!last || last.power !== 1 || per || before) return null; last.power = Number(n[1]); }
    } else if (name === "squared" || name === "cubed") { if (!last || last.power !== 1 || per || prefix || before) return null; last.power = name === "squared" ? 2 : 3; }
    else if (name === "square" || name === "cubic") { if (before || prefix) return null; before = name === "square" ? 2 : 3; }
    else if (name === "per") { if (per || prefix || before) return null; per = true; }
    else {
      const mine = own.get(name);
      if (mine !== undefined) {
        const inner = deep < 3 ? /^[\\\s]/u.test(mine) && !/^\\(?:text|textnormal|mathrm)\s*\{/u.test(mine) ? macros(mine, deep + 1) : literalName(mine) : null;
        if (!inner || prefix && inner.length > 1 || inner.length > 1 && (per || before)) return null;
        inner.forEach((u, i) => out.push({ symbol: i ? u.symbol : prefix + u.symbol, power: before || u.power, per: per !== u.per }));
      } else if (name in PREFIXES && !prefix) { prefix = PREFIXES[name]; continue; }
      else if (name in UNITS || name in SHORT) { if (prefix && !(name in UNITS)) return null; out.push({ symbol: prefix + (UNITS[name] ?? SHORT[name]), power: before || 1, per }); }
      else return null;
      per = false; prefix = ""; before = 0;
    }
  }
  return per || prefix || before ? null : out;
}
const literalName = (text: string): Unit[] | null => {
  const boxed = /^\\(?:text|textnormal|mathrm)\s*\{([^{}\\]+)\}$/u.exec(text)?.[1], plain = boxed ?? text;
  return (boxed ? /^[\p{L}\p{N} ./°%-]+$/u : /^[\p{L}\p{N}/°]+$/u).test(plain) ? [{ symbol: plain, power: 1, per: false }] : null;
};
/** A unit typed with letters (`m/s`, `kg.m^2`): a point is the space between units, other spaces are not printed. */
function letters(source: string, between: Part[]): Part[] | null {
  const out: Part[] = [];
  let text = source.replace(/\\(?:text|textnormal|textrm|mathrm)\s*\{([^{}]*)\}/gu, "$1").replace(/\^\s*\{?\s*\\circ\s*\}?\s*|\\circ(?![A-Za-z])\s*/gu, "°").replace(/\\%/gu, "%").replace(/[μµ]/gu, "µ").replace(/\u2126/gu, "Ω").replace(/\u2103/gu, "°C");
  while (text) {
    let m = /^\s+/u.exec(text) ?? /^[\p{L}°%'′″/()\d]+/u.exec(text);
    if (m) { if (m[0].trim()) out.push({ kind: "unit", text: m[0] }); }
    else if (m = /^[.~]/u.exec(text)) out.push(...between);
    else if (m = /^\\cdot(?![A-Za-z])/u.exec(text)) out.push(MED, word("·"), MED);
    else if (m = /^\^\s*(?:(\d)|\{\s*([-\u2212]?\d+)\s*\})/u.exec(text)) out.push({ kind: "sup", text: minus(m[1] ?? m[2]) });
    else if (m = /^\\([A-Za-z]+)/u.exec(text)) { const known = own.has(m[1]) ? undefined : UNITS[m[1]] ?? SHORT[m[1]] ?? PREFIXES[m[1]]; if (!known) return null; out.push({ kind: "unit", text: known }); }
    else return null;
    text = text.slice(m[0].length);
  }
  return out;
}
/** `slash`: what follows a number begins with the sign of a fraction and stands right behind it. */
function unit(source: string, o: Options, alone: boolean): { parts: Part[]; close: boolean } | null {
  const between = phrase(o.get("inter-unit-product"), [THIN]);
  if (!between) return null;
  const units = /\\/u.test(source) ? macros(source) : null;
  // Commands only, and one of them not known: nothing to print for certain.
  if (!units && !source.replace(/\\[A-Za-z]+|[\s{}]/gu, "")) return null;
  if (!units) { const parts = letters(source, between); return parts && { parts, close: false }; }
  const mode = o.get("per-mode") ?? "power", one = (u: Unit, power = u.power): Part[] => [{ kind: "unit", text: u.symbol }, ...power === 1 ? [] : [{ kind: "sup", text: minus(power) } as Part]];
  const row = (all: Unit[], sign: number) => all.flatMap((u, i) => [...i ? between : [], ...one(u, u.per ? sign * u.power : u.power)]);
  // Degrees and minutes of an angle stand right behind the number, but not in a unit with others.
  const angle = units.length === 1 && /^[°′″]$/u.test(units[0].symbol) && units[0].power === 1 && !units[0].per;
  if (units.length > 1 && units.some(u => /^[°′″]$/u.test(u.symbol))) return null;
  if (!units.some(u => u.per) || mode === "power" || mode === "reciprocal") return { parts: row(units, -1), close: angle };
  if (mode !== "symbol") return null;
  const up = units.filter(u => !u.per), down = units.filter(u => u.per);
  return { parts: [...up.length ? row(up, 1) : alone ? [num("1")] : [], num("/"), ...down.length > 1 ? [num("(")] : [], ...row(down, 1), ...down.length > 1 ? [num(")")] : []], close: !up.length };
}
function angle(text: string, o: Options): Part[] | null {
  const parts = text.split(";").map(t => t.trim()), out: Part[] = [];
  if (parts.length === 2 || parts.length > 3) return null;
  for (const [i, part] of parts.entries()) {
    if (!part) continue;
    if (/[eEdD(]|\\|\+-/u.test(part)) return null;
    const n = number(part, o);
    if (!n) return null;
    out.push(...n, { kind: "unit", text: "°′″"[i] });
  }
  return out.length ? out : null;
}
function value(text: string, of: string, o: Options): Part[] | null {
  const u = unit(of, o, !text.trim()), space = phrase(o.get("quantity-product"), [THIN]);
  if (!u || !space) return null;
  if (!text.trim()) return u.parts;
  const n = number(text, o, true);
  return n && [...n, ...u.close || !u.parts.length ? [] : space, ...u.parts];
}
type Found = { name: string; end: number; parts: Part[] | null };
/** The command at `at` with all it has, or null when it is not one of siunitx. */
function commandAt(source: string, at: number): Found | null {
  COMMAND.lastIndex = at;
  const m = COMMAND.exec(source);
  if (!m || m.index !== at || foreign.has(m[1])) return null;
  const name = m[1], args: string[] = [];
  let end = at + m[0].length, options = "", odd = false;
  for (;;) {
    const from = end + /^\s*/u.exec(source.slice(end))![0].length;
    if (source[from] === "[" && args.length < (ARGS[name] ?? 2)) {
      let i = from + 1;
      for (; i < source.length && source[i] !== "]"; i++) if (source[i] === "\\") i++; else if (source[i] === "{") { const close = balancedAt(source, i); if (close < 0) return null; i = close - 1; }
      if (i >= source.length) return null;
      // \SI{5}[\$]{…}: a sign before the number.
      if (args.length || options) odd = true;
      options = source.slice(from + 1, i); end = i + 1; continue;
    }
    if (args.length === (ARGS[name] ?? 1)) break;
    const close = balancedAt(source, from);
    if (close < 0) break;
    args.push(source.slice(from + 1, close - 1)); end = close;
  }
  return { name, end, parts: odd || args.length !== ARGS[name] ? null : printed(name, args, options) };
}
function printed(name: string, args: string[], options: string): Part[] | null {
  const o = options ? apply(new Map(setup), options) : setup;
  if (o.has(UNKNOWN)) return null;
  if (name === "ang") return angle(args[0], o);
  if (name === "num") return number(args[0], o);
  if (name === "si" || name === "unit") return unit(args[0], o, true)?.parts ?? null;
  if (name === "SI" || name === "qty") return value(args[0], args[1], o);
  const range = /range$/u.test(name), of = args[range ? 2 : 1], all = range ? args.slice(0, 2) : args[0].split(";"), units = o.get(range ? "range-units" : "list-units") ?? "repeat";
  if (all.some(t => !t.trim()) || of !== undefined && units !== "repeat" && units !== "single") return null;
  const shown = all.map((t, i) => of === undefined || units === "single" && i < all.length - 1 ? number(t, o) : value(t, of, o));
  const and = phrase(o.get(all.length === 2 ? "list-pair-separator" : "list-final-separator"), [word(" and ")]), comma = phrase(o.get("list-separator"), [word(", ")]), to = phrase(o.get("range-phrase"), [word(" to ")]);
  if (shown.some(s => !s) || !and || !comma || !to || units === "single" && of !== undefined && all.some(t => /[(±]|\+-|\\pm/u.test(t))) return null;
  return shown.flatMap((s, i) => [...!i ? [] : range ? to : i === shown.length - 1 ? and : comma, ...s!]);
}

// ------------------------------------------------------------------------------------------------ for the page
const RAISED: Record<string, string> = { "\u2212": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
const asText = (parts: Part[]) => parts.map(p => p.kind === "thin" ? "\u202f" : p.kind === "med" ? "\u205f" : p.kind === "sup" ? [...p.text].map(c => RAISED[c]).join("") : p.text).join("");
const written = (source: string) => source.replace(/\s+/gu, " ").trim();
/** The text of a value for the page: "20 mA". `null`: not a command of siunitx; a value that is not certain is given as it is written. */
export function unitsLabel(source: string): string | null {
  const found = commandAt(source, 0);
  if (!found) return null;
  return found.parts && !source.slice(found.end).trim() ? asText(found.parts) : written(source);
}
/** Is what the PDF prints for this command certain? */
export function unitsKnown(source: string): boolean {
  const found = commandAt(source, 0);
  return !!found?.parts && !source.slice(found.end).trim();
}
/** The same for a command inside a longer text, and where it ends. */
export function unitsAt(source: string, at: number): { text: string; end: number } | null {
  const found = commandAt(source, at);
  return found && { text: found.parts ? asText(found.parts) : written(source.slice(at, found.end)), end: found.end };
}
const TEX: Record<string, string> = { "%": "\\%", "Ω": "\\Omega ", "°": "^{\\circ}", "′": "^{\\prime}", "″": "^{\\prime\\prime}", "µ": "\\text{µ}", "Å": "\\text{Å}" };
const letterTex = (text: string) => text.split(/([%Ω°′″µÅ])/u).filter(Boolean).map(t => TEX[t] ?? `\\mathrm{${t}}`).join("");
const texOf = (parts: Part[]) => parts.map((p, i) => p.kind === "thin" ? "\\," : p.kind === "med" ? "\\:" : p.kind === "sup" ? `^{${p.text.replace("\u2212", "-")}}` :
  p.kind === "unit" ? (/^[°′″]/u.test(p.text) && !["num", "unit"].includes(parts[i - 1]?.kind) ? "{}" : "") + letterTex(p.text) :
  p.kind === "word" ? p.text === "×" ? "{\\times}" : p.text === "·" ? "{\\cdot}" : `\\text{${p.text.replace(/\u00a0/gu, "~")}}` : p.text.replace("\u2212", "{-}").replace("±", "{\\pm}").replace(/,/gu, "{,}")).join("");
const asTex = (parts: Part[]) => `{${texOf(parts)}}`;
/** A value in the text that has an exponent, ± or ×, as a formula: it is one in the PDF, with the space of its operators and the ends of lines
 *  behind them. Null for the others, for what is not certain and for a range or a list, which have words between the values. */
export function unitsFormula(source: string): string | null {
  const found = /^\\(?:SI|qty|si|unit|num)(?![A-Za-z])/u.test(source) ? commandAt(source, 0) : null, parts = found?.parts;
  if (!parts || source.slice(found!.end).trim() || !parts.some(p => p.kind === "sup" || p.kind === "med") || parts.some(p => p.kind === "word" && !/^[×·]$/u.test(p.text))) return null;
  // Between two numbers they are operators; the unit is one box, whatever is in it.
  const from = parts.findIndex(p => p.kind === "unit"), end = from < 0 ? parts.length : from, out: string[] = [];
  for (let i = 0; i < end; i++) {
    const sign = parts[i].kind === "med" && parts[i + 2]?.kind === "med" ? { "±": "\\pm ", "×": "\\times ", "·": "\\cdot " }[parts[i + 1].text] : undefined;
    if (sign && i && i + 3 < end) { out.push(sign); i += 2; } else out.push(texOf([parts[i]]));
  }
  return out.join("") + (from < 0 ? "" : asTex(parts.slice(from)));
}
/** A formula with its values written so that KaTeX, which does not know siunitx, can draw them; the source of the formula stays. */
export function unitsTex(tex: string): string {
  if (!/\\(?:SI|si|qty|num|unit|ang|complex)/u.test(tex)) return tex;
  let out = "", from = 0;
  for (let at = 0; at < tex.length; at++) {
    if (tex[at] !== "\\") continue;
    const found = commandAt(tex, at);
    if (!found) { at++; continue; }
    const source = written(tex.slice(at, found.end)), mark = [..."|!@+;/\"~="].find(c => !source.includes(c));
    out += tex.slice(from, at) + (found.parts ? asTex(found.parts) : mark ? `\\verb${mark}${source}${mark}` : source);
    from = found.end; at = found.end - 1;
  }
  return out + tex.slice(from);
}
