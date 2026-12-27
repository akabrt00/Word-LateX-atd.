// WORD-SLIDES-001: an item on a slide that shows up step by step (\item<2-> …). Its own module, so that both the list
// code (word-lists.ts) and the editor schema (word-syntax.ts) use it without importing each other.

/** The label <2-> of an item on a slide in words: when the item shows up. */
export function overlayLabel(label:string|null|undefined):string|null {
  const spec=/^<([^<>\n]*)>$/u.exec(label??"");
  if(!spec)return null;
  const text=spec[1].trim(), one=/^(\d+)$/u.exec(text), from=/^(\d+)-$/u.exec(text), range=/^(\d+)-(\d+)$/u.exec(text);
  if(/^(?:\+|\.)(?:\(\d*\))?-?$/u.test(text))return "Postupně po kliknutí";
  if(from)return `Od ${from[1]}. kroku`;
  // "v kroku 3", not "v 3. kroku": the preposition would have to be "ve" before some numbers (ve 2., ve 3., ve 4.).
  if(one)return `Jen v kroku ${one[1]}`;
  if(range)return `V krocích ${range[1]}–${range[2]}`;
  return "Ukáže se jen v některém kroku";
}
