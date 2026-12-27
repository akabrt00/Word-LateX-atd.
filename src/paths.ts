// Names of project files as the user types them, compared the way Windows compares them.

/** A typed path with forward slashes and without "./" parts: "kapitoly\uvod.tex" → "kapitoly/uvod.tex". */
export const cleanRel = (rel: string) => rel.trim().replace(/\\/g, "/").split("/").filter((part) => part !== ".").join("/");

/** Letter case and the kind of slash do not make another file. */
export const samePath = (a: string, b: string) => cleanRel(a).toLowerCase() === cleanRel(b).toLowerCase();

/** The file or folder already there under this name, in whatever spelling. */
export const takenAs = (taken: Iterable<string>, rel: string) => [...taken].find((path) => samePath(path, rel)) ?? null;
