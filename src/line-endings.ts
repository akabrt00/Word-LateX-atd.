// The editor joins lines with LF; the file on disk gets back the line endings it had.

const ENDING = /\r\n|\r|\n/g;

/** Whether the editor's text is what the file holds, line endings aside. */
export const sameText = (editor: string, disk: string) => editor === disk || editor.replace(ENDING, "\n") === disk.replace(ENDING, "\n");

const split = (text: string) => ({ lines: text.split(/\r\n|\r|\n/), endings: text.match(ENDING) ?? [] });

/** Above this many compared pairs of lines a rough match is used instead of the longest one. */
const MAX_CELLS = 4_000_000;

/** For each line of `next` the line of `old` it stands for, or -1 for a line that was not there. */
function matchLines(old: string[], next: string[]): Int32Array {
  const found = new Int32Array(next.length).fill(-1);
  let start = 0, endOld = old.length, endNext = next.length;
  while (start < endOld && start < endNext && old[start] === next[start]) found[start] = start++;
  while (endOld > start && endNext > start && old[endOld - 1] === next[endNext - 1]) found[--endNext] = --endOld;
  const rows = endOld - start, cols = endNext - start;
  if (rows && cols && rows * cols <= MAX_CELLS) {
    // longest common subsequence of the changed part
    const best = new Uint32Array((rows + 1) * (cols + 1)), width = cols + 1;
    for (let i = rows - 1; i >= 0; i--) for (let j = cols - 1; j >= 0; j--)
      best[i * width + j] = old[start + i] === next[start + j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    for (let i = 0, j = 0; i < rows && j < cols;) {
      if (old[start + i] === next[start + j]) found[start + j++] = start + i++;
      else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
      else j++;
    }
  } else if (rows && cols) {
    const places = new Map<string, number[]>();
    for (let i = endOld - 1; i >= start; i--) { const at = places.get(old[i]); if (at) at.push(i); else places.set(old[i], [i]); }
    let from = start;
    for (let j = start; j < endNext; j++) {
      const at = places.get(next[j]);
      while (at?.length && at[at.length - 1] < from) at.pop();
      if (at?.length) { found[j] = at.pop()!; from = found[j] + 1; }
    }
  }
  // A line edited in place stands for the line it was: it follows the same neighbour.
  const limit = new Int32Array(next.length);
  for (let j = endNext - 1, to = endOld; j >= start; j--) { if (found[j] >= 0) to = found[j]; limit[j] = to; }
  for (let j = start, i = start; j < endNext; j++) {
    if (found[j] >= 0) i = found[j] + 1;
    else if (i < limit[j]) found[j] = i++;
  }
  return found;
}

/** The editor's text `next` with the line endings of the file it came from: a line that stays keeps
 *  its own, a new one gets the usual one of the file. */
export function keepEndings(disk: string, next: string): string {
  const old = split(disk);
  const count = new Map<string, number>();
  for (const ending of old.endings) count.set(ending, (count.get(ending) ?? 0) + 1);
  if (!count.size || (count.size === 1 && count.has("\n"))) return next;
  const usual = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  if (count.size === 1) return next.replace(ENDING, usual);
  const { lines } = split(next), from = matchLines(old.lines, lines);
  const endings = lines.slice(0, -1).map((_, i) => old.endings[from[i]] ?? usual);
  // A lone CR before an empty line ending in LF would be read back as one CRLF, and that empty line would be gone.
  endings.forEach((ending, i) => { if (ending === "\r" && lines[i + 1] === "" && endings[i + 1] === "\n") endings[i] = "\r\n"; });
  return lines.map((line, i) => line + (endings[i] ?? "")).join("");
}
