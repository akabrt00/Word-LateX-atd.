// WORD-WYSIWYG-001: comparing a long paper with its PDF takes tens of milliseconds; here typing never waits for it.
import { matchPages, type FlowText, type PaperHints, type PdfPage } from "./page-flow";
import { sameNames, sameText } from "./page-sheets-plan";

onmessage = (e: MessageEvent<{ id: number; pages: PdfPage[]; flow: FlowText[]; names: { headings: string[]; titles: string[]; hints: PaperHints } }>) => {
  const { id, pages, flow, names } = e.data, lines = pages.flatMap(p => p.lines);
  postMessage({ id, match: matchPages(pages, flow, names.hints), same: sameText(lines, flow.map(t => t.sure ?? t.text)) && sameNames(lines, names.headings, names.titles) });
};
