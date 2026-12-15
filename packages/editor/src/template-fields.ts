import { templateTag, type TemplateBinding, type DocumentEdit, type DocumentQuery, type DocumentSelection } from "@onodocs/sdk";
import { editorIcons } from "./editor-icons.js";
import { fieldName, isSampleImage } from "./template-editor-data.js";

type FieldCommand = Extract<DocumentEdit, { kind: "contentControl"; action: "update" | "unwrap" }> |
  Omit<Extract<DocumentEdit, { kind: "contentControl"; action: "wrap" }>, "selection">;

interface FieldEditor {
  readonly query: DocumentQuery<"document"> | undefined;
  readonly element: HTMLElement;
  readonly selection: DocumentSelection | undefined;
  readonly sample: unknown;
  readonly previewing: boolean;
  select(value: DocumentSelection): void;
  execute(command: FieldCommand): Promise<unknown>;
}

const fieldKinds = {
  value: { name: "Text field", description: "Insert a name, date, amount or other value.", icon: "replace" },
  repeat: { name: "Repeating content", description: "Repeat a table row or paragraph for each item.", icon: "table" },
  if: { name: "Conditional content", description: "Show a section only when a condition is met.", icon: "page" },
  image: { name: "Image field", description: "Use a logo or photo from your data.", icon: "image" },
  section: { name: "Reusable section", description: "Save selected content to use elsewhere.", icon: "save" },
  include: { name: "Insert reusable section", description: "Place a saved section with its own data.", icon: "link" },
} as const;

export function templateFields(root: ShadowRoot, editor: FieldEditor, action: (name: string) => Promise<void>, signal: AbortSignal) {
  let selectedId = "", kind: TemplateBinding["kind"] = "value", panel = "list";
  const get = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const field = get<HTMLSelectElement>('[aria-label="Data field"]'), section = get<HTMLInputElement>('[aria-label="Section name"]'), scope = get<HTMLSelectElement>('[aria-label="Template content scope"]'), format = get<HTMLSelectElement>('[aria-label="Value format"]'), currency = get<HTMLInputElement>('[aria-label="Currency"]'), width = get<HTMLInputElement>('[aria-label="Template image width"]'), height = get<HTMLInputElement>('[aria-label="Template image height"]'), image = get<HTMLInputElement>('[aria-label="Sample image"]');
  const inspector = get<HTMLFormElement>(".inspector"), status = get<HTMLOutputElement>("output"), list = get<HTMLDivElement>(".field-list");
  const report = (message: string, error = false) => { status.textContent = message; status.dataset.error = String(error); };
  function showPanel(value: string): void {
    panel = value;
    if (value !== "inspector") selectedId = "";
    get(".overview").hidden = editor.previewing || value !== "list";
    get(".picker").hidden = editor.previewing || value !== "picker";
    inspector.hidden = editor.previewing || value !== "inspector";
    get(".preview-panel").hidden = !editor.previewing;
  }
  function mode(): void {
    showPanel("list");
    const label = get(".mode-label"); label.textContent = editor.previewing ? "Preview" : "Design"; label.dataset.preview = String(editor.previewing);
    get('[data-action="design"]').hidden = !editor.previewing;
    refreshDataSummary();
  }
  function refreshDataSummary(): void {
    const multiple = Array.isArray(editor.sample), count = Array.isArray(editor.sample) ? editor.sample.length : 1;
    root.querySelectorAll(".data-summary").forEach(element => { element.textContent = multiple ? `${count} sample records. Preview shows the first record.` : "Sample values let you check the result before using real data."; });
    get('[data-action="batch"]').hidden = !multiple;
  }
  function icon(name: string): SVGElement {
    const result = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) result.setAttribute(key, value);
    result.innerHTML = editorIcons[name] ?? editorIcons.replace!;
    return result;
  }
  function bindingName(value: TemplateBinding): string { return fieldName("name" in value ? value.name + (value.kind === "include" && value.path?.length ? ` · ${value.path.join(".")}` : "") : value.path.join(".") || "Current item"); }
  function refreshBindings(): void {
    list.replaceChildren();
    for (const control of editor.query?.contentControls() ?? []) {
      if (!control.tag?.startsWith("onodocs:")) continue;
      let value: TemplateBinding;
      try { value = JSON.parse(control.tag.slice(8)); if (!fieldKinds[value.kind]) continue; } catch { continue; }
      const button = document.createElement("button"), text = document.createElement("span"), title = document.createElement("strong"), type = document.createElement("small");
      button.type = "button"; button.className = "field-item"; button.dataset.controlId = control.id;
      title.textContent = bindingName(value); type.textContent = fieldKinds[value.kind].name;
      if (value.kind === "value" && value.path.length === 1 && control.parent) {
        const parent = editor.query!.within(control.parent).closest("contentControl").first();
        if (parent?.tag?.startsWith("onodocs:")) {
          try { const container: TemplateBinding = JSON.parse(parent.tag.slice(8)); title.textContent = `${bindingName(container)} · ${bindingName(value)}`; } catch { }
        }
      }
      text.append(title, type); button.append(icon(fieldKinds[value.kind].icon), text);
      button.addEventListener("click", () => editBinding(control.id)); list.append(button);
    }
    get(".count").textContent = String(list.childElementCount);
    if (!list.childElementCount) { const empty = document.createElement("p"); empty.className = "empty"; empty.textContent = "No fields yet. Select the text or table row you want to fill, then choose Add field."; list.append(empty); }
  }
  function refreshFields(selected = field.value): void {
    field.replaceChildren(new Option("Choose a data field", ""));
    const query = editor.query;
    let owner = selectedId ? query?.get(selectedId)?.parent : editor.selection ? query?.get(editor.selection.start.paragraphId) : undefined;
    let reusableContext: string | undefined;
    while (owner) {
      if (owner.kind === "contentControl" && owner.tag?.startsWith("onodocs:")) {
        try {
          const container: TemplateBinding = JSON.parse(owner.tag.slice(8));
          if (container.kind === "repeat") break;
          if (container.kind === "section") { reusableContext = bindingName(container); break; }
        } catch { }
      }
      owner = owner.parent;
    }
    const context = Array.isArray(editor.sample) ? editor.sample[0] : editor.sample;
    function visit(value: unknown, path: string[], label: string): void {
      const collection = Array.isArray(value), object = value !== null && typeof value === "object" && !(value instanceof Date), picture = isSampleImage(value);
      const allowed = kind === "repeat" ? collection : kind === "if" ? typeof value === "boolean" || collection : kind === "image" ? value === null || picture : kind === "include" ? true : !object;
      if (allowed && path.length) field.add(new Option(label, JSON.stringify(path)));
      if (collection) {
        if (value[0] && typeof value[0] === "object" && !(value[0] instanceof Date)) for (const [key, child] of Object.entries(value[0])) visit(child, [key], `${reusableContext ?? `${label} item`} · ${key}`);
        else if (value.length && kind === "value") field.add(new Option(reusableContext ?? `${label} item`, "[]"));
      } else if (object && !picture) for (const [key, child] of Object.entries(value)) visit(child, [...path, key], label ? `${label}.${key}` : key);
    }
    if (kind === "include") field.add(new Option("Current record", "[]"));
    visit(context, [], "");
    if (selected && ![...field.options].some(option => option.value === selected)) field.add(new Option(`${reusableContext ? `${reusableContext} · ` : ""}${JSON.parse(selected).join(".") || "Current item"} (not in sample values)`, selected));
    field.value = selected;
  }
  function selectionSummary(): void {
    const range = editor.selection, paragraph = range && editor.query?.get(range.start.paragraphId);
    const control = selectedId && editor.query?.get(selectedId);
    get(".selection-note span").textContent = control ? control.text.slice(0, 200) || "Selected field" : paragraph?.kind === "paragraph" ? range!.start.paragraphId === range!.end.paragraphId ? paragraph.text.slice(range!.start.offset, range!.end.offset) || paragraph.text || "Empty paragraph" : "Multiple paragraphs selected" : "Select content in the document.";
  }
  function showFields(): void {
    get(".section-label").hidden = !["section", "include"].includes(kind); section.disabled = !!get(".section-label").hidden;
    get(".field-label").hidden = kind === "section"; field.disabled = kind === "section";
    get(".field-label span").textContent = kind === "repeat" ? "Repeat for each item in" : kind === "if" ? "Show when this value is true or has items" : kind === "image" ? "Image source" : "Data field";
    get(".format-label").hidden = kind !== "value";
    get(".currency-label").hidden = kind !== "value" || format.value !== "currency"; currency.disabled = !!get(".currency-label").hidden;
    get(".image-settings").hidden = kind !== "image"; width.disabled = height.disabled = kind !== "image";
    get(".scope-label").hidden = !!selectedId; get(".scope-summary").hidden = !selectedId;
    get(".scope-summary").textContent = `Applies to: ${scope.selectedOptions[0]?.textContent ?? "selected content"}.`;
    get(".inspector-heading").textContent = `${selectedId ? "Edit" : "Add"} ${fieldKinds[kind].name.toLowerCase()}`;
    get(".field-description").textContent = fieldKinds[kind].description;
    get('button[type="submit"]').textContent = selectedId ? "Save changes" : kind === "repeat" ? "Repeat selected content" : kind === "if" ? "Add condition" : "Insert field";
    get('[data-action="remove"]').hidden = !selectedId;
    for (const option of scope.options) option.disabled = option.value === "selection" && !["value", "image"].includes(kind);
    if (scope.selectedOptions[0]?.disabled) scope.value = "paragraph";
    selectionSummary();
  }
  function addField(value: TemplateBinding["kind"]): void {
    kind = value; selectedId = ""; format.value = "text"; field.value = "";
    const p = editor.selection && editor.query?.get(editor.selection.start.paragraphId);
    const inTable = p && editor.query?.within(p).closest("table").first();
    scope.value = kind === "repeat" && inTable ? "row" : ["value", "image"].includes(kind) ? "selection" : "paragraph";
    refreshFields(""); showFields(); showPanel("inspector"); field.focus(); report("");
  }
  function editBinding(id: string): void {
    const control = editor.query?.get(id); if (control?.kind !== "contentControl") return;
    const query = editor.query!, paragraphs = query.within(control).paragraphs().all();
    let content = control.children[0]; while (content?.kind === "contentControl") content = content.children[0];
    scope.value = content?.kind === "row" ? "row" : content?.kind === "table" ? "table" : paragraphs.length ? "paragraph" : "selection";
    if (paragraphs.length) editor.select({ start: { paragraphId: paragraphs[0]!.id, offset: 0 }, end: { paragraphId: paragraphs.at(-1)!.id, offset: paragraphs.at(-1)!.text.length } });
    else {
      const paragraph = query.within(control).closest("paragraph").first();
      if (paragraph) {
        const selected = new Set(query.within(control).runs().map(run => run.id));
        let offset = 0, start: number | undefined, end = 0;
        for (const run of query.within(paragraph).runs()) { if (selected.has(run.id)) { start ??= offset; end = offset + run.text.length; } offset += run.text.length; }
        if (start !== undefined) editor.select({ start: { paragraphId: paragraph.id, offset: start }, end: { paragraphId: paragraph.id, offset: end } });
        scope.value = "selection";
      }
    }
    let value: TemplateBinding;
    try { value = JSON.parse(control.tag!.slice(8)); } catch { report("This field could not be read.", true); return; }
    selectedId = id; kind = value.kind; refreshFields("path" in value && value.path ? JSON.stringify(value.path) : "");
    if ("name" in value) section.value = value.name;
    if (value.kind === "image") { width.value = String(value.width); height.value = String(value.height); }
    if (value.kind === "value") { format.value = value.format?.kind === "date" ? "date" : value.format?.kind === "number" ? value.format.options?.style === "currency" ? "currency" : "number" : "text"; if (value.format?.kind === "number" && value.format.options?.currency) currency.value = value.format.options.currency; }
    showFields(); showPanel("inspector"); (kind === "section" ? section : field).focus(); report("");
  }
  function binding(): TemplateBinding {
    const path = field.value ? JSON.parse(field.value) as string[] : [];
    switch (kind) {
      case "section": return { kind, name: section.value };
      case "include": return { kind, name: section.value, path };
      case "repeat": case "if": return { kind, path };
      case "image": return { kind, path, width: Number(width.value), height: Number(height.value) };
      default: return { kind: "value", path, ...(format.value === "text" ? {} : { format: format.value === "date" ? { kind: "date" as const } : { kind: "number" as const, ...(format.value === "currency" ? { options: { style: "currency" as const, currency: currency.value } } : {}) } }) };
    }
  }
  async function bind(name: "bind" | "remove") {
    if (editor.previewing) throw new Error("Return to the template before changing fields.");
    const control = selectedId && editor.query?.get(selectedId);
    const value: TemplateBinding = name === "remove" && control && control.kind === "contentControl" ? JSON.parse(control.tag!.slice(8)) : binding();
    const properties = { tag: templateTag(value), title: "name" in value ? `${value.kind}: ${value.name}` : `${value.kind}: ${value.path.join(".")}` };
    await editor.execute(name === "remove" ? { kind: "contentControl", action: "unwrap", controlId: selectedId } : selectedId ? { kind: "contentControl", action: "update", controlId: selectedId, ...properties } : { kind: "contentControl", action: "wrap", scope: scope.value as "selection" | "paragraph" | "row" | "table", ...properties });
    selectedId = ""; showPanel("list"); refreshBindings(); report(name === "remove" ? "Field removed. The document content is unchanged." : "Field saved in the template.");
  }
  for (const [key, value] of Object.entries(fieldKinds)) {
    const button = document.createElement("button"), title = document.createElement("strong"), description = document.createElement("small");
    button.type = "button"; button.className = "choice"; title.textContent = value.name; description.textContent = value.description; button.append(icon(value.icon), title, description);
    button.addEventListener("click", () => addField(key as TemplateBinding["kind"]), { signal }); get(["section", "include"].includes(key) ? ".reusable" : ".common").append(button);
  }
  root.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach(button => button.addEventListener("click", () => { void action(button.dataset.action!); }, { signal }));
  inspector.addEventListener("submit", event => { event.preventDefault(); void action("bind"); }, { signal });
  image.addEventListener("change", () => {
    const file = image.files?.[0], selected = field.value, targets: { record: Record<string, unknown>; key: string }[] = [];
    if (file && !["image/png", "image/jpeg"].includes(file.type)) { image.value = ""; report("Choose a PNG or JPEG image.", true); return; }
    function collectImages(value: unknown, path: string[]): void {
      if (Array.isArray(value)) { for (const child of value) collectImages(child, []); }
      else if (value !== null && typeof value === "object" && !isSampleImage(value)) for (const [key, child] of Object.entries(value)) {
        const childPath = [...path, key];
        if (child === null || isSampleImage(child)) { if (JSON.stringify(childPath) === selected) targets.push({ record: value as Record<string, unknown>, key }); }
        else collectImages(child, childPath);
      }
    }
    if (file) collectImages(editor.sample, []);
    if (file && targets.length) void file.arrayBuffer().then(bytes => { for (const { record, key } of targets) record[key] = { bytes: new Uint8Array(bytes), mediaType: file.type }; image.value = ""; report("Sample image loaded."); }).catch(error => report(String(error), true));
  }, { signal });
  format.addEventListener("change", showFields, { signal });
  editor.element.addEventListener("pointerup", () => { if (panel === "inspector") requestAnimationFrame(selectionSummary); }, { signal });
  editor.element.addEventListener("keyup", () => { if (panel === "inspector") selectionSummary(); }, { signal });
  return { mode, bind, report, showPanel, refreshBindings, refreshFields, refreshDataSummary };
}
