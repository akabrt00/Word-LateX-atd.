// The formula at the cursor of the LaTeX editor, for the visual equation editor (equation.ts). Pure.

/** The maths around `pos`: where its body is, and what wraps it. */
export interface MathBody {
  /** The body inside the delimiters or environment. */
  from: number;
  to: number;
  body: string;
  /** "inline", "display", or an environment name. */
  kind: string;
  /** \label{…} and \nonumber kept out of the visual editor and put back at the end. */
  keep: string;
}

const ENVS = "equation|align|gather|multline|eqnarray|displaymath|alignat|flalign";

/** The formula containing `pos`. Pure. */
export function mathBodyAt(doc: string, pos: number): MathBody | null {
  // \\[2pt] is a row break, not the start of display maths: the backslash of a delimiter is never itself escaped.
  const patterns: [RegExp, (m: RegExpExecArray) => [number, string]][] = [
    [new RegExp(`\\\\begin\\{(${ENVS})(\\*?)\\}([\\s\\S]*?)\\\\end\\{\\1\\2\\}`, "g"), (m) => [m[0].indexOf("}") + 1, m[1] + m[2]]],
    [/(?<=(?<!\\)(?:\\\\)*)\\\[([\s\S]*?)(?<=(?<!\\)(?:\\\\)*)\\\]/g, () => [2, "display"]],
    [/\$\$([\s\S]*?)\$\$/g, () => [2, "display"]],
    [/(?<=(?<!\\)(?:\\\\)*)\\\(([\s\S]*?)(?<=(?<!\\)(?:\\\\)*)\\\)/g, () => [2, "inline"]],
    [/(?<![\\$])\$((?:\\.|[^$\\\n])+)\$(?!\$)/g, () => [1, "inline"]],
  ];
  for (const [re, describe] of patterns) {
    for (let m = re.exec(doc); m; m = re.exec(doc)) {
      const end = m.index + m[0].length;
      // Maths has no blank line: this delimiter has no pair of its own, the real formula may start inside.
      if (m[3] === undefined && /\n[ \t]*\r?\n/.test(m[1])) {
        re.lastIndex = m.index + 2;
        continue;
      }
      if (pos < m.index || pos > end) continue;
      const [lead, kind] = describe(m);
      const inner = m[3] ?? m[1];
      const from = m.index + (m[3] !== undefined ? m[0].indexOf(inner, lead) : lead);
      const to = from + inner.length;
      const keep = (inner.match(/\\label\{[^}]*\}|\\nonumber|\\notag/g) ?? []).join(" ");
      const body = inner.replace(/\\label\{[^}]*\}|\\nonumber|\\notag/g, "").trim();
      return { from, to, body, kind, keep };
    }
  }
  return null;
}

/** Whether a row of align or gather has its own \label or \nonumber: at the end of the formula it would belong to the last row. */
export function rowsKeepTheirOwn(math: MathBody): boolean {
  if (!math.keep || !/^(?:align|alignat|flalign|eqnarray|gather)\*?$/.test(math.kind)) return false;
  let depth = 0;
  for (const m of math.body.matchAll(/\\(?:(begin|end)(?![A-Za-z])|cr(?![A-Za-z])|[\s\S])|[{}]/g)) {
    if (m[1]) depth += m[1] === "begin" ? 1 : -1;
    else if (m[0] === "{") depth++;
    else if (m[0] === "}") depth--;
    else if (!depth && (m[0] === "\\\\" || m[0] === "\\cr")) return true;
  }
  return false;
}
