import type { DocumentEdit, DocumentParagraph, DocumentQuery, DocumentRun, DocumentSelection, TextFormatting } from "@onodocs/sdk";

type Content = DocumentQuery<"document">;
interface LinkSelection {
  readonly range: DocumentSelection;
  readonly target: string;
  readonly formatting: TextFormatting;
}

const appearance = { underline: true, color: "#0563c1", colorTheme: "hyperlink" } as const;
const isCollapsed = ({ start, end }: DocumentSelection) => start.paragraphId === end.paragraphId && start.offset === end.offset;
const address = (run: Pick<DocumentRun, "link"> | undefined) => run?.link ? (run.link.kind === "bookmark" ? "#" : "") + run.link.target : "";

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

export function linkDetails(content: Content, paragraphs: readonly DocumentParagraph[], selection: DocumentSelection) {
  const link = selectedLink(content, paragraphs[0], selection), { range } = link;
  const ranges = paragraphs.map(({ id, selection }) => content.range({
    start: id === range.start.paragraphId ? range.start : selection.start,
    end: id === range.end.paragraphId ? range.end : selection.end,
  }));
  const runs = ranges.flatMap(part => part.runs);
  return { ...link, runs, text: ranges.map(part => part.text).join("\n"), mixed: runs.some(run => address(run) !== link.target) };
}

export function linkEdit({ range, formatting, runs }: ReturnType<typeof linkDetails>, target: string | null, delegated: boolean): DocumentEdit | undefined {
  if (target !== null && typeof target !== "string") throw new TypeError("Choose a link address or remove the link.");
  if (isCollapsed(range)) return target === null ? undefined
    : { kind: "paste", selection: range, paragraphs: [{ runs: [{ text: target, link: target, formatting: { ...formatting, ...appearance } }] }] };
  const link = { kind: "link" as const, selection: range, target };
  if (target !== null && delegated && runs.some(({ link, properties: { authored, effective } }) =>
    link || authored.color || authored.colorTheme || authored.underline !== undefined || effective.color || effective.underline)) {
    const commands: Extract<DocumentEdit, { kind: "link" }>[] = [];
    for (const run of runs) {
      const tooltip = !target.startsWith("#") && run.link?.kind === "external" ? run.link.tooltip : null;
      const previous = commands.at(-1);
      if (previous && previous.tooltip === tooltip) commands[commands.length - 1] = { ...previous, selection: { start: previous.selection.start, end: run.selection.end } };
      else commands.push({ ...link, selection: run.selection, tooltip });
    }
    return commands.length ? { kind: "batch", commands } : undefined;
  }
  if (target !== null) return { kind: "batch", commands: [link, { kind: "format", selection: range, formatting: appearance }] };
  const linked = runs.filter(({ link, properties: { authored, effective } }) => link && !!authored.underline === !!effective.underline);
  return { kind: "batch", commands: [link, ...linked.map(run => ({ kind: "format" as const, selection: run.selection, formatting: { underline: null, color: null } }))] };
}
