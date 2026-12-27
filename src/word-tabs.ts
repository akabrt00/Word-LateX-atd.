/** The tab a key moves to in a row of tabs (arrows go around, Home and End to the ends), or null for any other key. */
export function nextTab<T extends string>(tabs: readonly T[], current: T, key: string): T | null {
  const at = tabs.indexOf(current), n = tabs.length;
  if (at < 0) return null;
  const to = key === "ArrowRight" ? at + 1 : key === "ArrowLeft" ? at - 1 : key === "Home" ? 0 : key === "End" ? n - 1 : null;
  return to === null ? null : tabs[(to + n) % n];
}
