import { textHighlightColors } from "@onodocs/sdk";
import type { DocumentEdit, DocumentDrawing, DocumentElement, DocumentImage, DocumentQuery, DocumentSelection, DocumentTable, DocumentParagraph, TextFormatting, TableContent, TableBorder, CellProperties, PropertyPatch } from "@onodocs/sdk";

type Paragraph = Extract<DocumentEdit, { kind: "paste" }>["paragraphs"][number];
type Run = Paragraph["runs"][number];

type Destination = Readonly<{ headingStyle(level: number): string; bookmarks: ReadonlySet<string> }>;

export function readClipboard(html: string, destination: Destination, listState = { groups: new Map<string, number>(), next: 0 }): { paragraphs: readonly Paragraph[]; convertedObjects: boolean } {
  const template = document.createElement("template");
  template.innerHTML = html;
  const output: Paragraph[] = [];
  let colorContext: CanvasRenderingContext2D | undefined;
  let convertedObjects = false;
  let properties: Paragraph["properties"], dropCap: Paragraph["dropCap"];
  let runs: Run[] = [], alignment: Paragraph["alignment"], list: Paragraph["list"] = null, preserve = false;
  const flush = (empty = false) => { if (runs.length || empty) output.push({ runs, ...(dropCap !== undefined ? { dropCap } : {}), ...(properties ? { properties } : {}), list: list ?? null, ...(alignment ? { alignment } : {}) }); runs = []; };
  const append = (text: string, formatting: TextFormatting, link?: string | null) => {
    if (!preserve) { text = text.replace(/[\t\n\r ]+/g, " "); if (!runs.length || runs.at(-1)!.text.endsWith(" ")) text = text.replace(/^ /, ""); }
    if (text) runs.push({ text, formatting, link: link ?? null });
  };
  const walk = (node: Node, inherited: TextFormatting, link?: string | null) => {
    if (node.nodeType === Node.TEXT_NODE) { append(node.textContent ?? "", inherited, link); return; }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.localName;
    const wordList = node.getAttribute("style")?.match(/mso-list:\s*(?:(Ignore)|l(\d+)\s+level(\d+))/i);
    if (["script", "style", "iframe", "object", "embed", "template", "head", "meta", "link", "noscript"].includes(tag) || node.hidden || node.style.display === "none" || wordList?.[1]) return;
    if (tag === "ul" || tag === "ol") {
      flush(); const previous = list;
      const key = node.dataset.onodocsList, group = previous?.group ?? (key === undefined ? undefined : listState.groups.get(key)) ?? listState.next++;
      if (key !== undefined) listState.groups.set(key, group);
      list = { kind: tag === "ol" ? "decimal" : "bullet", level: Math.min(8, previous ? previous.level + 1 : 0), group };
      for (const child of node.childNodes) walk(child, inherited, link);
      flush(); list = previous; return;
    }
    const block = ["p", "div", "section", "article", "blockquote", "pre", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr"].includes(tag);
    const previousAlignment = alignment, previousPreserve = preserve, previousProperties = properties, previousDropCap = dropCap;
    if (block) { flush(); alignment = undefined; dropCap = node.dataset.onodocsDropCap === undefined ? undefined : JSON.parse(node.dataset.onodocsDropCap); properties = node.dataset.onodocsParagraph ? JSON.parse(node.dataset.onodocsParagraph) : undefined; }
    const heading = /^h([1-6])$/.exec(tag)?.[1], previousList = list;
    if (heading) properties = { ...properties, styleId: destination.headingStyle(Number(heading)) };
    if (wordList) {
      const label = node.querySelector<HTMLElement>('[style*="mso-list:Ignore" i]'), marker = label?.textContent?.trim() ?? "";
      const kind = /^\(?([\p{L}]{1,2}|[ivxlcdm]+|\d+)[.)]$/iu.test(marker) ? "decimal" : /^\D?$/u.test(marker) ? "bullet" : undefined;
      if (kind) {
        const key = `word:${wordList[2]}`, group = listState.groups.get(key) ?? listState.next++;
        listState.groups.set(key, group);
        list = { kind, level: Math.min(8, Number(wordList[3]) - 1), group };
      } else label!.setAttribute("style", "");
    }
    const align = node.style.textAlign || node.getAttribute("align");
    if (["left", "center", "right", "justify"].includes(align ?? "")) alignment = align === "justify" ? "both" : align as Paragraph["alignment"];
    preserve ||= tag === "pre" || node.style.whiteSpace.startsWith("pre");
    const formatting: TextFormatting = heading ? {} : { ...inherited, ...htmlFormatting(node) };
    if (tag === "a") { const target = node.dataset.onodocsBookmark === undefined ? node.getAttribute("href") ?? "" : "#" + node.dataset.onodocsBookmark; link = /^(https?:\/\/|mailto:).+/i.test(target) || target.startsWith("#") && destination.bookmarks.has(target.slice(1)) ? target : null; }
    if (node.dataset.onodocsChart !== undefined) { runs.push({ text: "", chart: JSON.parse(node.dataset.onodocsChart), link: link ?? null }); }
    else if (node.dataset.onodocsEquation !== undefined) { runs.push({ text: node.textContent ?? "", equation: JSON.parse(node.dataset.onodocsEquation) }); }
    else if (tag === "br") {
      const type = node.dataset.onodocsBreak ?? (node.style.breakBefore === "page" || node.style.pageBreakBefore === "always" ? "page" : node.style.breakBefore === "column" ? "column" : undefined);
      runs.push({ text: "\n", ...(type === "page" || type === "column" ? { breaks: [{ offset: 0, type }] } : {}), formatting, link: link ?? null });
    }
    else if (tag === "img") {
      const data = node.getAttribute("src")?.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/i);
      if (!data) { append(node.getAttribute("alt") ?? "", formatting, link); convertedObjects = true; return; }
      const metadata = node.dataset.onodocsImage ? JSON.parse(node.dataset.onodocsImage) : {};
      const dimension = (value: string, attribute: string | null) => value.endsWith("pt") ? parseFloat(value) : parseFloat(value || attribute || "0") * 0.75;
      const image = { hyperlinks: metadata.hyperlinks, shadow: metadata.shadow, rotation: metadata.rotation, flipHorizontal: metadata.flipHorizontal, flipVertical: metadata.flipVertical, crop: metadata.crop, layout: metadata.layout, bytes: Uint8Array.from(atob(data[2]!), value => value.charCodeAt(0)), mediaType: data[1]!.toLowerCase() as "image/png" | "image/jpeg", width: metadata.width ?? dimension(node.style.width, node.getAttribute("width")), height: metadata.height ?? dimension(node.style.height, node.getAttribute("height")), description: node.getAttribute("alt") ?? "" };
      if (!(image.width > 0 && image.height > 0)) throw new Error("The pasted image needs a width and height.");
      runs.push({ text: "", image, formatting, link: link ?? null });
    }
    else {
      if ((tag === "td" || tag === "th") && runs.length) runs.push({ text: "\t", formatting });
      for (const child of node.childNodes) walk(child, formatting, link);
    }
    if (block) { flush(!node.textContent?.trim() && !node.querySelector("p,div,li,tr")); alignment = previousAlignment; properties = previousProperties; dropCap = previousDropCap; list = previousList; }
    preserve = previousPreserve;
  };
  const base: TextFormatting = { textEffect: "none", verticalAlignment: "baseline", highlight: "none", bold: false, italic: false, underline: false, strike: false, fontSize: 11, fontFamily: "Calibri", color: "#000000" };
  for (const node of template.content.childNodes) walk(node, base);
  flush();
  return { paragraphs: output, convertedObjects: convertedObjects || !!template.content.querySelector("table") };

  function htmlFormatting(element: HTMLElement): TextFormatting {
    const style = element.style, tag = element.localName;
    const value: { -readonly [K in keyof TextFormatting]: TextFormatting[K] } = {};
    const effect = element.dataset.onodocsTextEffect;
    if (effect && ["none", "outline", "shadow", "outlineShadow", "emboss", "imprint"].includes(effect)) value.textEffect = effect as NonNullable<TextFormatting["textEffect"]>;
    if (["b", "strong", "th"].includes(tag)) value.bold = true;
    if (["i", "em"].includes(tag)) value.italic = true;
    if (tag === "u") value.underline = true;
    if (["s", "strike", "del"].includes(tag)) value.strike = true;
    if (style.fontWeight) value.bold = style.fontWeight === "bold" || Number(style.fontWeight) >= 600;
    if (style.fontStyle) value.italic = ["italic", "oblique"].includes(style.fontStyle);
    const decoration = style.textDecorationLine || style.textDecoration;
    if (decoration) { value.underline = decoration.includes("underline"); value.strike = decoration.includes("line-through"); }
    const size = style.fontSize.match(/^([\d.]+)(pt|px)$/);
    if (size && Number(size[1]) > 0) value.fontSize = Math.max(.5, Math.round(Number(size[1]) * (size[2] === "px" ? .75 : 1) * 2) / 2);
    const family = style.fontFamily || element.getAttribute("face");
    if (family) value.fontFamily = family.split(",")[0]!.trim().replace(/^["']|["']$/g, "");
    const vertical = style.verticalAlign || (element.localName === "sup" ? "super" : element.localName === "sub" ? "sub" : "");
    if (["baseline", "super", "sub"].includes(vertical)) value.verticalAlignment = vertical === "super" ? "superscript" : vertical === "sub" ? "subscript" : "baseline";
    if (style.backgroundColor) {
      const context = colorContext ??= document.createElement("canvas").getContext("2d")!;
      context.fillStyle = "transparent"; context.fillStyle = style.backgroundColor;
      const color = context.fillStyle.toUpperCase(), entry = Object.entries(textHighlightColors).find(([, value]) => value === color);
      if (entry) value.highlight = entry[0] as keyof typeof textHighlightColors;
    }
    const color = style.color || element.getAttribute("color");
    if (color) {
      const context = colorContext ??= document.createElement("canvas").getContext("2d")!;
      context.fillStyle = "#000000"; context.fillStyle = color;
      if (/^#[\da-f]{6}$/i.test(context.fillStyle)) value.color = context.fillStyle;
    }
    return value;
  }
}

export async function readImageFile(file: Blob, maximumWidth = 432): Promise<NonNullable<Run["image"]>> {
  if (file.type !== "image/png" && file.type !== "image/jpeg") throw new TypeError("Choose a PNG or JPEG image.");
  const bitmap = await createImageBitmap(file), width = Math.min(bitmap.width * .75, maximumWidth), height = width * bitmap.height / bitmap.width;
  bitmap.close();
  return { bytes: new Uint8Array(await file.arrayBuffer()), mediaType: file.type, width, height };
}

function clipboardLink(element: HTMLElement, link: import("@onodocs/sdk").DocumentRun["link"]): HTMLElement {
  const target = link ? (link.kind === "bookmark" ? "#" : "") + link.target : undefined;
  if (!target || !/^(https?:\/\/|mailto:|#).+/i.test(target)) return element;
  const anchor = document.createElement("a"); anchor.href = target; if (link?.kind === "bookmark") anchor.dataset.onodocsBookmark = link.target; anchor.append(element); return anchor;
}

function createClipboardImage(picture: DocumentImage, src: string): HTMLElement {
  const img = document.createElement("img"); img.src = src; img.alt = picture.description ?? ""; img.style.width = `${picture.width}pt`; img.style.height = `${picture.height}pt`;
  const hyperlinks = picture.hyperlinks === undefined ? undefined : Object.fromEntries(Object.entries(picture.hyperlinks).map(([trigger, link]) => [trigger, { target: (link.kind === "bookmark" ? "#" : "") + link.target, tooltip: link.kind === "external" ? link.tooltip : undefined }]));
  img.dataset.onodocsImage = JSON.stringify({ hyperlinks, shadow: picture.shadow, width: picture.width, height: picture.height, rotation: picture.rotation, flipHorizontal: picture.flipHorizontal, flipVertical: picture.flipVertical, crop: picture.crop, layout: picture.layout });
  return clipboardLink(img, picture.parent?.kind === "run" ? picture.parent.link : undefined);
}

interface ClipboardMedia {
  imageData(id: string): { bytes: Uint8Array; mediaType: string };
  chartContent(id: string): Run["chart"];
}

export function clipboardObject(object: DocumentImage | DocumentDrawing, media: ClipboardMedia): HTMLElement {
  const span = document.createElement("span");
  if (object.kind === "image") {
    const { bytes, mediaType } = media.imageData(object.id);
    if (mediaType === "image/png" || mediaType === "image/jpeg") {
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      return createClipboardImage(object, `data:${mediaType};base64,${btoa(binary)}`);
    }
    span.textContent = object.description || "Picture";
  } else {
    if (object.chart) span.dataset.onodocsChart = JSON.stringify(media.chartContent(object.id));
    span.textContent = object.description || object.chart?.title || object.textPath?.text ||
      (object.group ? "Drawing group" : object.chart ? "Chart" : "Shape");
  }
  return clipboardLink(span, object.parent?.kind === "run" ? object.parent.link : undefined);
}

function selectedParagraphs(query: DocumentQuery<"document">, selection: DocumentSelection) {
  const start = query.paragraphContext(selection.start.paragraphId), end = query.paragraphContext(selection.end.paragraphId);
  if (!start || !end || start.storyId !== end.storyId || end.ordinal < start.ordinal) throw new RangeError("Select text within one story.");
  return query.paragraphs(start.ordinal, end.ordinal + 1).all();
}

function ancestors({ parent }: DocumentElement) {
  const elements = new Set<DocumentElement>();
  for (; parent; parent = parent.parent) elements.add(parent);
  return elements;
}

export function writeClipboard(query: DocumentQuery<"document">, selection: DocumentSelection, media: ClipboardMedia): { text: string; html: string } {
  const all = selectedParagraphs(query, selection), closing = ancestors(all.at(-1)!), container = document.createElement("div");
  const text = appendBlocks(container, query, all, new Set([...ancestors(all[0]!)].filter(element => closing.has(element))), media, selection);
  return { text, html: container.innerHTML };
}

function appendBlocks(container: HTMLElement, query: DocumentQuery<"document">, all: readonly DocumentParagraph[], owners: ReadonlySet<DocumentElement>, media: ClipboardMedia, selection: DocumentSelection): string {
  const last = all.length - 1, text: string[] = [];
  const lists: { element: HTMLElement; group: string; kind: string }[] = [];
  let copied: DocumentTable | undefined, initial: HTMLElement | undefined, initialText = "", initialDropCap: DocumentParagraph["dropCap"];
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (let index = 0; index <= last; index++) {
    const paragraph = all[index]!;
    const from = index === 0 ? selection.start.offset : 0, to = index === last ? selection.end.offset : paragraph.text.length;
    const selectedText = paragraph.text.slice(from, to);
    if (initial) text[text.length - 1] += selectedText; else text.push(selectedText);
    const table = [...ancestors(paragraph)].filter((element): element is DocumentTable => element.kind === "table" && !owners.has(element)).at(-1);
    if (table && table !== copied) { container.append(clipboardTable(query, table, media).element); lists.length = 0; }
    copied = table;
    if (table) continue;
    const list = paragraph.list && ["bullet", "decimal"].includes(paragraph.list.kind) ? paragraph.list : undefined;
    const p = document.createElement(list ? "li" : "p"); p.style.textAlign = paragraph.alignment === "both" ? "justify" : paragraph.alignment; p.style.whiteSpace = "pre-wrap"; p.style.margin = "0";
    const { styleId, ...properties } = paragraph.properties.effective;
    p.dataset.onodocsParagraph = JSON.stringify(properties);
    let offset = 0;
    for (const run of query.within(paragraph).runs()) {
      const limit = offset + run.text.length;
      const appendText = (begin: number, end: number) => {
        if (begin >= end && !run.equation) return;
        const span = document.createElement("span"), format = run.properties.effective;
        if (begin === 0 && end === run.text.length && run.semantic.kind === "officeMath") {
          if (!run.equation) throw new Error("This equation contains unsupported structures. Select its text to copy a plain-text portion, or retain it in the original Word document.");
          span.dataset.onodocsEquation = JSON.stringify(run.equation);
        }
        let cursor = begin;
        for (const value of run.breaks) {
          if (value.offset < begin || value.offset >= end) continue;
          span.append(run.text.slice(cursor, value.offset));
          const br = document.createElement("br"); br.dataset.onodocsBreak = value.type; br.style.breakBefore = value.type; span.append(br); cursor = value.offset + 1;
        }
        span.append(run.text.slice(cursor, end));
        span.dataset.onodocsTextEffect = format.textEffect ?? "none";
        span.style.fontWeight = format.bold ? "bold" : "normal"; span.style.fontStyle = format.italic ? "italic" : "normal";
        span.style.textDecoration = [format.underline ? "underline" : "", format.strike ? "line-through" : ""].filter(Boolean).join(" ") || "none";
        span.style.fontSize = `${format.fontSize ?? 11}pt`; span.style.fontFamily = format.fontFamily ?? "Calibri"; span.style.color = format.color ?? "#000000";
        span.style.verticalAlign = format.verticalAlignment === "superscript" ? "super" : format.verticalAlignment === "subscript" ? "sub" : "baseline";
        if (format.highlight && format.highlight !== "none") span.style.backgroundColor = textHighlightColors[format.highlight];
        p.append(clipboardLink(span, run.link));
      };
      let cursor = Math.max(0, from - offset);
      const end = Math.min(run.text.length, to - offset);
      for (const object of run.children) {
        if (object.kind !== "image" && object.kind !== "drawing") continue;
        const position = object.position;
        if (!position) throw new Error("This object has no editable text position.");
        if (position.offset < from || position.offset > to || position.offset === to && to !== paragraph.text.length) continue;
        const at = position.offset - offset;
        appendText(cursor, Math.min(end, at)); cursor = at;
        p.append(clipboardObject(object, media));
      }
      if (cursor < end || run.equation && !run.text.length && offset >= from && (offset < to || offset === to && to === paragraph.text.length)) appendText(cursor, end);
      offset = limit;
      if (offset > to) break;
    }
    if (initial) p.prepend(...initial.childNodes);
    const next = all[index + 1];
    if (paragraph.dropCap && index < last && next && paragraph.parent === next.parent && paragraph.sectionIndex === next.sectionIndex) {
      if (!initial) initialDropCap = from === 0 && to === paragraph.text.length ? paragraph.dropCap : undefined;
      initialText += selectedText; initial = p; continue;
    }
    p.dataset.onodocsDropCap = JSON.stringify(initialDropCap && selectedText.length ? { ...initialDropCap, characters: [...segmenter.segment(initialText)].length } : null);
    initial = undefined; initialText = ""; initialDropCap = undefined;
    if (list) {
      const { group, kind } = list, depth = Math.min(list.level, lists.length);
      lists.splice(depth + 1);
      if (lists[depth]?.group !== group || lists[depth]?.kind !== kind) {
        lists.splice(depth);
        const element = document.createElement(kind === "bullet" ? "ul" : "ol"); element.dataset.onodocsList = group;
        (lists.at(-1)?.element.lastElementChild ?? container).append(element); lists.push({ element, group, kind });
      }
      lists.at(-1)!.element.append(p);
    } else { lists.length = 0; container.append(p); }
  }
  return text.join("\n");
}

export type ClipboardCells = TableContent;

type ClipboardBlock = ClipboardCells["cells"][number]["blocks"][number];

export function readClipboardBlocks(html: string, destination: Destination): { blocks: readonly ClipboardBlock[]; convertedObjects: boolean } {
  const template = document.createElement("template"); template.innerHTML = html;
  const listState = { groups: new Map<string, number>(), next: 0 };
  for (const [index, list] of [...template.content.querySelectorAll<HTMLElement>("ol,ul")].entries()) list.dataset.onodocsList ??= `clipboard:${index}`;
  const tables = [...template.content.querySelectorAll("table")].filter(table => !table.parentElement?.closest("table"));
  let convertedObjects = false;
  const blocks = tables.length ? readBlocks(template.content, tables).filter(block => "cells" in block || block.runs.length) : [];
  return { blocks, convertedObjects };
  function readBlocks(container: Node, tables: readonly HTMLTableElement[], style = "", bold = false): ClipboardBlock[] {
    const blocks: ClipboardBlock[] = [], range = document.createRange(); range.setStart(container, 0);
    for (const next of [...tables, undefined]) {
      if (next) range.setEndBefore(next); else range.setEnd(container, container.childNodes.length);
      const wrapper = template.content.ownerDocument.createElement("div"); wrapper.setAttribute("style", style);
      if (bold && !wrapper.style.fontWeight) wrapper.style.fontWeight = "bold";
      wrapper.append(range.cloneContents());
      if (wrapper.childNodes.length) {
        const content = readClipboard(wrapper.outerHTML, destination, listState);
        blocks.push(...content.paragraphs); convertedObjects ||= content.convertedObjects;
      }
      if (next) { blocks.push(readTable(next)); range.setStartAfter(next); }
    }
    return blocks;
  }
  function readTable(table: HTMLTableElement): ClipboardCells {
    const cells: ClipboardCells["cells"][number][] = [], covered = new Set<string>();
    let columns = 0;
    for (const [rowIndex, row] of [...table.rows].entries()) {
      let column = 0;
      for (const cell of row.cells) {
        while (covered.has(`${rowIndex}:${column}`)) column++;
        const remaining = table.rows.length - rowIndex, rowSpan = Math.min(cell.rowSpan || remaining, remaining), columnSpan = cell.colSpan;
        for (let index = column; index < column + columnSpan; index++) {
          if (covered.has(`${rowIndex}:${index}`)) throw new Error("The clipboard table has overlapping merged cells.");
          for (let row = rowIndex; row < rowIndex + rowSpan; row++) covered.add(`${row}:${index}`);
        }
        const nested = [...cell.querySelectorAll("table")].filter(value => value.parentElement?.closest("table") === table);
        const blocks = readBlocks(cell, nested, cell.getAttribute("style") ?? "", cell.localName === "th");
        cells.push({ row: rowIndex, column, rowSpan, columnSpan, properties: clipboardCellProperties(cell), blocks: blocks.length ? blocks : [{ runs: [] }] });
        column += columnSpan; columns = Math.max(columns, column);
      }
    }
    if (!cells.length) throw new Error("The clipboard table is empty.");
    for (let row = 0; row < table.rows.length; row++) for (let column = 0; column < columns; column++) {
      if (!covered.has(`${row}:${column}`)) cells.push({ row, column, rowSpan: 1, columnSpan: 1, blocks: [{ runs: [] }] });
    }
    const properties: ClipboardCells["properties"] = table.dataset.onodocsTable ? JSON.parse(table.dataset.onodocsTable) : undefined;
    return { rows: table.rows.length, columns, ...(properties ? { properties } : {}), cells };
  }
}

export function readClipboardCells(html: string, text: string): ClipboardCells | undefined {
  if (html.trim() || !text.includes("\t")) return;
  const rows: string[][] = []; let row: string[] = [], value = "", quoted = false, closed = false;
  const source = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  for (let index = 0; index < source.length; index++) {
    const character = source[index]!;
    if (quoted) { if (character === '"') { if (source[index + 1] === '"') { value += '"'; index++; } else { quoted = false; closed = true; } } else value += character; }
    else if (character === "\t" || character === "\n") { row.push(value); value = ""; closed = false; if (character === "\n") { rows.push(row); row = []; } }
    else if (character === '"' && !value && !closed) quoted = true;
    else { if (closed) throw new Error("A quoted clipboard cell must end at a tab or line break."); value += character; }
  }
  if (quoted) throw new Error("The clipboard contains an unfinished quoted cell.");
  if (row.length || value || closed || !rows.length) { row.push(value); rows.push(row); }
  const columns = rows.reduce((count, row) => Math.max(count, row.length), 0);
  if (rows.some(row => row.length !== columns)) throw new Error("Paste tab-separated rows with the same number of columns.");
  return { rows: rows.length, columns, cells: rows.flatMap((row, rowIndex) => row.map((text, column) => ({ row: rowIndex, column, rowSpan: 1, columnSpan: 1, blocks: [{ runs: [{ text }] }] }))) };
}

type CellRange = Readonly<{ rowIndex: number; columnIndex: number; rowCount: number; columnCount: number }>;

export function writeClipboardCells(query: DocumentQuery<"document">, table: DocumentTable, range: CellRange, media: ClipboardMedia): { text: string; html: string } {
  const { element, text } = clipboardTable(query, table, media, range);
  return { html: element.outerHTML, text: text.map(row => row.map(value => /["\t\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value).join("\t")).join("\n") };
}

function clipboardTable(query: DocumentQuery<"document">, table: DocumentTable, media: ClipboardMedia, range: CellRange = { rowIndex: 0, columnIndex: 0, rowCount: table.rows.length, columnCount: table.rows.reduce((count, row) => row.cells.reduce((count, cell) => Math.max(count, cell.columnIndex + cell.columnSpan), count), 0) }) {
  const output = document.createElement("table"), text = Array.from({ length: range.rowCount }, () => Array<string>(range.columnCount).fill(""));
  const { styleId, look, columnWidths, ...tableProperties } = table.properties.effective;
  const widths = columnWidths?.slice(range.columnIndex, range.columnIndex + range.columnCount);
  output.dataset.onodocsTable = JSON.stringify({ ...tableProperties, ...(widths?.length === range.columnCount && widths.every(width => width! > 0) ? { columnWidths: widths } : {}) });
  output.style.borderCollapse = "collapse";
  const cellsByPosition = new Map<string, DocumentTable["rows"][number]["cells"][number]>();
  for (let i = range.rowIndex; i < range.rowIndex + range.rowCount; i++) for (const cell of table.rows[i]!.cells) {
    if (cell.mergedRange && cell.mergedRange.rowIndex !== i) cellsByPosition.set(`${i}:${cell.columnIndex}`, cell);
  }
  for (let rowIndex = range.rowIndex; rowIndex < range.rowIndex + range.rowCount; rowIndex++) {
    const row = output.insertRow();
    let column = range.columnIndex;
    for (const cell of table.rows[rowIndex]!.cells) {
      if (cell.columnIndex < range.columnIndex || cell.columnIndex >= range.columnIndex + range.columnCount) continue;
      if (cell.columnIndex > column) row.insertCell().colSpan = cell.columnIndex - column;
      column = cell.columnIndex + cell.columnSpan;
      const merged = cell.mergedRange;
      if (merged && merged.rowIndex !== rowIndex) continue;
      const target = row.insertCell(); target.colSpan = cell.columnSpan; target.rowSpan = merged?.rowCount ?? 1;
      const { width, borders: directBorders, ...appearance } = cell.properties.effective;
      const endRow = rowIndex + target.rowSpan, sourceRow = table.rows[rowIndex]!, bottom = target.rowSpan === 1 ? directBorders : cellsByPosition.get(`${endRow - 1}:${cell.columnIndex}`)?.properties.effective.borders;
      const fallback = tableProperties.borders;
      const absent: TableBorder = { style: "nil" };
      const properties = { textDirection: "lrTb", verticalAlignment: "top", noWrap: false, shading: "auto", ...appearance, borders: {
        top: directBorders?.top ?? fallback?.[rowIndex === 0 ? "top" : "insideH"] ?? absent,
        bottom: bottom?.bottom ?? fallback?.[endRow === table.rows.length ? "bottom" : "insideH"] ?? absent,
        start: directBorders?.start ?? fallback?.[cell.columnIndex === sourceRow.cells[0]!.columnIndex ? "start" : "insideV"] ?? absent,
        end: directBorders?.end ?? fallback?.[cell.columnIndex + cell.columnSpan === sourceRow.cells.at(-1)!.columnIndex + sourceRow.cells.at(-1)!.columnSpan ? "end" : "insideV"] ?? absent,
      } };
      target.dataset.onodocsCell = JSON.stringify(properties);
      if (properties.shading !== "auto") target.style.backgroundColor = properties.shading;
      if (properties.verticalAlignment) target.style.verticalAlign = properties.verticalAlignment === "center" ? "middle" : properties.verticalAlignment;
      if (properties.noWrap) target.style.whiteSpace = "nowrap";
      for (const [logical, physical] of [["top", "top"], ["start", "left"], ["bottom", "bottom"], ["end", "right"]] as const) {
        const margin = properties.margins?.[logical]; if (margin !== undefined) target.style.setProperty(`padding-${physical}`, `${margin}pt`);
        const border = properties.borders?.[logical]; if (border) target.style.setProperty(`border-${physical}`, ["nil", "none"].includes(border.style) ? "none" : `${border.width ?? 0.5}pt ${border.style === "single" ? "solid" : ["double", "dashed", "dotted"].includes(border.style) ? border.style : "solid"} ${border.color ?? "#000000"}`);
      }
      const paragraphs = query.within(cell).paragraphs().all();
      if (paragraphs.length) text[rowIndex - range.rowIndex]![cell.columnIndex - range.columnIndex] =
        appendBlocks(target, query, paragraphs, ancestors(cell), media, { start: paragraphs[0]!.selection.start, end: paragraphs.at(-1)!.selection.end });
    }
  }
  return { element: output, text };
}

function clipboardCellProperties(cell: HTMLTableCellElement): PropertyPatch<CellProperties> {
  if (cell.dataset.onodocsCell) {
    const value: unknown = JSON.parse(cell.dataset.onodocsCell);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The clipboard cell properties are invalid.");
    return value as PropertyPatch<CellProperties>;
  }
  const result: { -readonly [K in keyof CellProperties]?: CellProperties[K] } = {}, style = cell.style;
  const points = (value: string) => { const number = Number.parseFloat(value); return Number.isFinite(number) ? value.endsWith("pt") ? number : value.endsWith("px") ? number * 0.75 : undefined : undefined; };
  const color = (value: string) => { const context = document.createElement("canvas").getContext("2d")!; context.fillStyle = "transparent"; context.fillStyle = value; return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : undefined; };
  const fill = color(style.backgroundColor || cell.getAttribute("bgcolor") || ""); if (fill) result.shading = fill;
  const vertical = style.verticalAlign || cell.getAttribute("valign"); if (vertical === "top" || vertical === "middle" || vertical === "bottom") result.verticalAlignment = vertical === "middle" ? "center" : vertical;
  if (style.whiteSpace === "nowrap" || cell.hasAttribute("nowrap")) result.noWrap = true;
  const margins: Record<string, number> = {}, borders: Record<string, NonNullable<CellProperties["borders"]>["top"]> = {};
  for (const [logical, physical] of [["top", "top"], ["start", "left"], ["bottom", "bottom"], ["end", "right"]]) {
    const padding = points(style.getPropertyValue(`padding-${physical}`)); if (padding !== undefined) margins[logical!] = padding;
    const borderStyle = style.getPropertyValue(`border-${physical}-style`), width = points(style.getPropertyValue(`border-${physical}-width`)), borderColor = color(style.getPropertyValue(`border-${physical}-color`));
    if (borderStyle === "none" || borderStyle === "hidden") borders[logical!] = { style: "nil" };
    else if (["solid", "double", "dashed", "dotted"].includes(borderStyle) && width !== undefined) borders[logical!] = { style: borderStyle === "solid" ? "single" : borderStyle as "double" | "dashed" | "dotted", width, ...(borderColor ? { color: borderColor } : {}) };
  }
  if (Object.keys(margins).length) result.margins = margins;
  if (Object.keys(borders).length) result.borders = borders;
  return result;
}
