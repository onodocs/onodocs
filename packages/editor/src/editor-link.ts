import type { DocumentEdit, DocumentParagraph, DocumentQuery, DocumentRun, DocumentSelection, TextFormatting } from "@onodocs/sdk";

type Content = DocumentQuery<"document">;
interface LinkSelection {
  readonly range: DocumentSelection;
  readonly target: string;
  readonly formatting: TextFormatting;
}

const appearance = { underline: true, color: "#0563c1", colorTheme: "hyperlink" } as const;
const isCollapsed = ({ start, end }: DocumentSelection) => start.paragraphId === end.paragraphId && start.offset === end.offset;
const address = (run: DocumentRun | undefined) => run?.link ? (run.link.kind === "bookmark" ? "#" : "") + run.link.target : "";

export function selectedLink(content: Content, paragraph: DocumentParagraph | undefined, selection: DocumentSelection): LinkSelection {
  const runs = paragraph ? content.within(paragraph).runs().all() : [], { offset } = selection.start, caret = isCollapsed(selection);
  let first = runs.findIndex(run => run.selection.end.offset > offset || caret && run.selection.end.offset === offset);
  if (first < 0) first = runs.length - 1;
  const run = runs[first], target = address(run), formatting = run?.properties.authored ?? {};
  if (!run || !target || !caret) return { range: selection, target, formatting };
  let last = first;
  while (address(runs[first - 1]) === target) first--;
  while (address(runs[last + 1]) === target) last++;
  return { range: { start: runs[first]!.selection.start, end: runs[last]!.selection.end }, target, formatting };
}

export function linkEdit(content: Content, paragraphs: readonly DocumentParagraph[], selection: DocumentSelection, target: string | null): DocumentEdit | undefined {
  const { range, formatting } = selectedLink(content, paragraphs[0], selection);
  if (isCollapsed(range)) return target === null ? undefined
    : { kind: "paste", selection: range, paragraphs: [{ runs: [{ text: target, link: target, formatting: { ...formatting, ...appearance } }] }] };
  const link = { kind: "link" as const, selection: range, target };
  if (target !== null) return { kind: "batch", commands: [link, { kind: "format", selection: range, formatting: appearance }] };
  const linked = paragraphs.flatMap(({ id, selection }) => content.range({
    start: id === range.start.paragraphId ? range.start : selection.start,
    end: id === range.end.paragraphId ? range.end : selection.end,
  }).runs).filter(({ link, properties: { authored, effective } }) => link && !!authored.underline === !!effective.underline);
  return { kind: "batch", commands: [link, ...linked.map(run => ({ kind: "format" as const, selection: run.selection, formatting: { underline: null, color: null } }))] };
}
