// WORD-WYSIWYG-001: a formula drawn on the page of Word mode, with the values of siunitx written as the PDF has them.
import katex from "katex";
import { unitsTex } from "./tex-units.ts";

/** What KaTeX puts where: heights and depths in its em, children in a line or under each other (for page-math.ts). */
export type MathBox = { classes?: string[]; text?: string; children?: MathBox[]; height?: number; depth?: number };
export const mathTree = (tex: string): MathBox => (katex as unknown as { __renderToDomTree(tex: string, options: object): MathBox }).__renderToDomTree(unitsTex(tex), { throwOnError: false, output: "html" });
export const drawMath = (tex: string, displayMode = false): string => katex.renderToString(unitsTex(tex), { throwOnError: false, displayMode });
