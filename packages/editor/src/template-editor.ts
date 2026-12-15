import { createEditor, type EditorOptions, type WordEditor } from "./editor.js";
import { openTemplate, openDocument } from "@onodocs/sdk/browser";
import type { DocumentInput, DocumentSnapshot } from "@onodocs/sdk";
import { editorIcons } from "./editor-icons.js";
import { templateFields } from "./template-fields.js";
import { editTemplateData } from "./template-editor-data.js";

export interface TemplateEditorOptions extends EditorOptions {
  readonly sampleData?: unknown;
  readonly locale?: string;
}
export interface TemplateEditor {
  readonly editor: WordEditor;
  readonly element: HTMLElement;
  readonly previewing: boolean;
  open(input: DocumentInput, name?: string): Promise<void>;
  preview(data?: unknown): Promise<void>;
  design(): Promise<void>;
  captureTemplate(): Promise<DocumentSnapshot>;
  saveTemplate(): Promise<Uint8Array<ArrayBuffer>>;
  dispose(): void;
}

export function createTemplateEditor(options: TemplateEditorOptions): TemplateEditor {
  const host = document.createElement("section"), root = host.attachShadow({ mode: "open" });
  host.className = "onodocs-template-editor";
  root.innerHTML = `<style>
:host{display:block;font:14px "Segoe UI",Arial,sans-serif;color:#29313d;background:#eceef1;--accent:#a33327}*{box-sizing:border-box}[hidden]{display:none!important}
button,input,select{font:inherit;color:inherit}button{cursor:pointer;border:1px solid #d7dce2;border-radius:6px;padding:9px 12px;background:white;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:38px}button:hover:not(:disabled){background:#f3f5f7}button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button.primary{background:var(--accent);border-color:var(--accent);color:white}button.primary:hover:not(:disabled){background:#87291f}button.quiet{border-color:transparent;background:transparent}button.danger{color:#a33327}svg{width:18px;height:18px;flex:none}h1,h2,h3,p{margin:0}h1{font-size:18px;font-weight:600}h2{font-size:16px}h3{font-size:14px}p{line-height:1.5;color:#647080}small{font-size:12px;color:#647080}
.topbar{background:white;padding:16px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid #d7dce2}.identity{display:flex;align-items:center;gap:12px}.identity>svg{width:28px;height:28px;color:var(--accent)}.title-line{display:flex;align-items:center;gap:10px}.mode-label{font-size:11px;letter-spacing:.03em;background:#f1eee9;border-radius:4px;padding:3px 7px;color:#725847}.filename{display:block;margin-top:4px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.actions{display:flex;flex-wrap:wrap;gap:7px;align-items:center}.workspace{display:grid;grid-template-columns:300px minmax(0,1fr);min-height:720px}.document{min-width:0}aside{padding:22px 18px;background:white;border-right:1px solid #d7dce2;min-width:0}.section-heading{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px}.count{background:#f0f2f5;padding:3px 7px;border-radius:12px;font-size:12px}.intro{margin:0 0 17px}.wide{width:100%}.field-list{display:grid;gap:7px;margin-top:16px}.field-item{justify-content:flex-start;text-align:left;width:100%;padding:11px 10px;gap:10px}.field-item svg{color:#8b554a}.field-item span{min-width:0;display:grid;gap:3px}.field-item strong{font-size:13px;font-weight:600;overflow-wrap:anywhere}.field-item small{font-size:11px}.empty{padding:22px 4px}.sidebar-footer{border-top:1px solid #e9ecf0;margin-top:22px;padding-top:16px;display:grid;gap:8px}.sidebar-footer p{font-size:12px}.file-actions{display:flex;gap:6px}.file-actions button{flex:1;font-size:12px}.back{padding:4px 0;min-height:28px;color:#647080;margin-bottom:14px}.choices{display:grid;gap:8px}.choice{display:grid;grid-template-columns:24px 1fr;justify-items:start;align-items:start;text-align:left;padding:14px 11px;gap:5px 9px}.choice svg{grid-row:1/3;margin-top:2px}.choice strong{font-weight:600}.choice small{line-height:1.4}.advanced{margin-top:16px}.advanced summary{cursor:pointer;color:#647080;padding:8px 0;font-size:12px}.advanced .choices{margin-top:5px}.inspector-heading{margin-bottom:7px}.selection-note{margin:15px 0;padding:10px 12px;border-left:3px solid #d9c2b9;background:#faf7f5;font-size:12px;overflow-wrap:anywhere}.selection-note strong{display:block;margin-bottom:4px;color:#4d4946}.inspector label{display:grid;gap:6px;margin:14px 0;font-size:12px;font-weight:600}.inspector input,.inspector select{width:100%;min-width:0;min-height:38px;border:1px solid #d7dce2;border-radius:5px;background:white;padding:8px;font-weight:400;font-size:13px}.inspector input[type=file]{font-size:11px}.sizes{display:grid;grid-template-columns:1fr 1fr;gap:10px}.help{font-size:12px;margin-top:6px}.inspector-actions{display:grid;gap:6px;margin-top:20px}.inspector-actions button{width:100%}.preview-note{border:1px solid #e4ded6;border-radius:8px;background:#faf8f5;padding:18px;margin-bottom:18px}.preview-note h2{margin-bottom:8px}.preview-note p{font-size:13px}.preview-note+button{margin-bottom:20px}.status{display:block;border-top:1px solid #d7dce2;background:white;padding:10px 22px;font-size:12px;line-height:1.5;color:#647080}.status:empty{display:none}.status[data-error=true]{color:#a33327;background:#fff4f2}.mode-label[data-preview=true]{background:#e8f2ee;color:#356654}
@media(max-width:1000px){.topbar{align-items:flex-start;flex-wrap:wrap}.workspace{grid-template-columns:270px minmax(0,1fr)}aside{padding:18px 14px}}@media(max-width:720px){.workspace{grid-template-columns:1fr}aside{border-right:0;border-bottom:1px solid #d7dce2;max-height:45dvh;overflow:auto}.field-list{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}.topbar{padding:14px}.topbar .actions{width:auto;margin-left:auto}.topbar button{flex:1;min-height:44px}.filename{max-width:220px}.choices{grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}.inspector{max-width:520px}.sidebar-footer{margin-top:16px}button{min-height:44px}}
</style><header class="topbar"><div class="identity"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${editorIcons.page}</svg><div><div class="title-line"><h1>Template designer</h1><span class="mode-label">Design</span></div><small class="filename">Untitled template</small></div></div><div class="actions"><button data-action="design" hidden>Back to template</button><slot name="header-actions"></slot></div></header>
<div class="workspace"><aside aria-label="Template fields"><section class="overview"><div class="section-heading"><h2>Template fields</h2><span class="count">0</span></div><p class="intro">Choose a field to edit it, or select document content and add one.</p><button class="wide primary" data-action="add">+ Add field</button><div class="field-list"></div><div class="sidebar-footer"><div class="file-actions"><button data-action="open">Open template</button><button data-action="new">New template</button></div><p class="data-summary"></p></div></section>
<section class="picker" hidden><button class="quiet back" data-action="list">← Template fields</button><h2>Add a field</h2><p class="intro">What should this part of the document do?</p><div class="choices common"></div><details class="advanced"><summary>Reusable sections</summary><div class="choices reusable"></div></details></section>
<form class="inspector" hidden><button type="button" class="quiet back" data-action="list">← Template fields</button><h2 class="inspector-heading"></h2><p class="help field-description"></p><div class="selection-note"><strong>Selected content</strong><span></span></div><label class="field-label"><span>Data field</span><select aria-label="Data field" required></select></label><label class="section-label">Section name<input aria-label="Section name" value="signature" required></label><label class="scope-label">Apply to<select aria-label="Template content scope"><option value="selection">Selected text</option><option value="paragraph">Selected paragraphs</option><option value="row">Table row</option><option value="table">Whole table</option></select></label><p class="help scope-summary" hidden></p><label class="format-label">Display as<select aria-label="Value format"><option value="text">Text</option><option value="number">Number</option><option value="currency">Currency</option><option value="date">Date</option></select></label><label class="currency-label">Currency<input aria-label="Currency" value="USD" required></label><div class="image-settings"><div class="sizes"><label>Width (pt)<input aria-label="Template image width" type="number" value="96" min="0.1" step="any" required></label><label>Height (pt)<input aria-label="Template image height" type="number" value="64" min="0.1" step="any" required></label></div><label>Sample image<input aria-label="Sample image" type="file" accept="image/png,image/jpeg"></label></div><div class="inspector-actions"><button class="primary" type="submit">Insert field</button><button type="button" class="quiet danger" data-action="remove" hidden>Remove field</button></div></form>
<section class="preview-panel" hidden><div class="preview-note"><h2>Document preview</h2><p>Sample values have filled the template. You can edit this document and download it as Word or PDF.</p></div><h3>Try different values</h3><p class="help">Change sample values, then refresh the preview. Your template stays separate.</p><button class="wide" data-action="data">Edit sample values</button><div class="sidebar-footer"><p class="data-summary"></p><button data-action="batch" hidden>Download all documents</button></div></section></aside><div class="document"></div></div><output class="status" role="status"></output>`;
  options.container.append(host);
  const get = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  let sample: unknown = structuredClone(options.sampleData ?? { customer: "Willow Design", amount: 1250, date: "2026-10-08", includeNote: true, items: [{ name: "Design", price: 1250 }], logo: null });
  let design: DocumentSnapshot | undefined, previewing = false, disposed = false, busy = false;
  const lifetime = new AbortController();
  const templateCommands = [
    { name: "add", label: "Add field", group: "Fields", icon: "new" },
    { name: "list", label: "Show fields", group: "Fields", icon: "list" },
    { name: "data", label: "Sample values", group: "Preview", icon: "table" },
    { name: "preview", label: "Preview document", group: "Preview", icon: "find" },
    { name: "save", label: "Download template", group: "Template", icon: "save" },
  ].map(command => ({ id: `template:${command.name}`, label: command.label, ribbon: { tab: "Template", group: command.group, icon: command.icon }, execute: async () => action(command.name) }));
  const editor = createEditor({ ...options, container: get(".document"), commands: [...options.commands ?? [], ...templateCommands], toolbar: options.toolbar === false ? false : [...(options.toolbar ?? ["save", "pdf", "undo", "redo", "bold", "italic", "underline", "strike", "color", "font", "size", "alignment", "style", "list", "table", "tableTools", "image", "imageTools", "link", "find", "replace", "page", "header", "footer"]).filter(name => !["open", "new"].includes(name)), ...templateCommands.map(command => command.id)], async onChange(editor, change) { fields.refreshBindings(); await options.onChange?.(editor, change); } });
  const fields = templateFields(root, {
    element: editor.element,
    get selection() { return editor.selection; }, get query() { return editor.document?.content; },
    get sample() { return sample; }, get previewing() { return previewing; },
    select: value => editor.select(value), execute: command => editor.execute(command),
  }, action, lifetime.signal);
  const { report, mode, refreshBindings } = fields;
  function download(bytes: Uint8Array<ArrayBuffer>, name: string): void {
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    const link = document.createElement("a"); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const api: TemplateEditor = {
    editor, element: host, get previewing() { return previewing; },
    async open(input, name) { await editor.open(input, name); design = undefined; previewing = false; get(".filename").textContent = name ?? "Untitled template"; mode(); refreshBindings(); report("Template ready. Choose a field to edit it, or add a new field."); },
    async preview(value) {
      const original = await api.captureTemplate(), template = await openTemplate(original, { ...options.document, signal: lifetime.signal });
      try {
        const values = value ?? sample, record = Array.isArray(values) ? values[0] : values;
        if (record === undefined) throw new Error("Add a sample record before previewing.");
        const generated = await template.instantiate(record, { ...(options.locale && { locale: options.locale }), signal: lifetime.signal });
        await editor.open(generated, "generated.docx");
        design = original; previewing = true; mode(); report("Preview ready. Changes here affect this generated document only.");
      }
      finally { template.dispose(); }
    },
    async design() { if (design) { await editor.open(design, "template.docx"); design = undefined; previewing = false; mode(); refreshBindings(); report("Template restored. Generated-document edits stay out of the template."); } },
    async captureTemplate() {
      if (design) return design;
      if (!editor.document) throw new Error("Open a template first.");
      return editor.document.captureModel({ signal: lifetime.signal });
    },
    async saveTemplate() {
      if (!design) return editor.save();
      const original = await openDocument(design, { ...options.document, signal: lifetime.signal });
      try { return await original.save(); } finally { original.dispose(); }
    },
    dispose() { if (disposed) return; disposed = true; design = undefined; lifetime.abort(); editor.dispose(); host.remove(); },
  };
  async function action(name: string): Promise<void> {
    if (disposed || busy) return;
    let returnFocus = root.activeElement;
    while (returnFocus?.shadowRoot?.activeElement) returnFocus = returnFocus.shadowRoot.activeElement;
    busy = true; host.setAttribute("aria-busy", "true"); editor.element.inert = true;
    try {
      if (name === "add" || name === "list") { if (previewing) await api.design(); fields.showPanel(name === "add" ? "picker" : "list"); }
      else if (name === "open") {
        const file = document.createElement("input"); file.type = "file"; file.accept = ".docx";
        file.addEventListener("change", () => { if (file.files?.[0]) void api.open(file.files[0], file.files[0].name).catch(error => report(String(error), true)); }, { once: true }); file.click();
      } else if (name === "new") { await editor.newDocument(); design = undefined; previewing = false; get(".filename").textContent = "Untitled template"; mode(); refreshBindings(); report("Select document content, then add a field."); }
      else if (name === "bind" || name === "remove") {
        await fields.bind(name);
      } else if (name === "data") {
        const result = await editTemplateData(root, sample, lifetime.signal);
        if (result) { sample = result.value; fields.refreshFields(); fields.refreshDataSummary(); report(previewing ? "Sample values saved. Refresh the preview to see the result." : "Sample values saved."); }
      } else if (name === "preview") await api.preview();
      else if (name === "design") await api.design();
      else if (name === "save") download(await api.saveTemplate(), "template.docx");
      else if (name === "batch") {
        const values = sample; if (!Array.isArray(values)) throw new TypeError("Add multiple records in Sample values to generate several documents.");
        const template = await openTemplate(await api.captureTemplate(), { ...options.document, signal: lifetime.signal });
        try { let count = 0; for await (const bytes of template.batch(values, { ...(options.locale ? { locale: options.locale } : {}), signal: lifetime.signal })) download(bytes, `document-${++count}.docx`); report(`Downloaded ${count} documents.`); }
        finally { template.dispose(); }
      }
    } catch (error) { report(error instanceof Error ? error.message : String(error), true); options.onError?.(error); }
    finally {
      busy = false; host.setAttribute("aria-busy", "false"); editor.element.inert = false;
      if (name === "add") get<HTMLElement>(".picker .choice").focus({ preventScroll: true });
      else if (["list", "bind", "remove"].includes(name)) get<HTMLElement>('.overview [data-action="add"]').focus({ preventScroll: true });
      else if (name === "data" && returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    }
  }
  refreshBindings(); mode(); report("Open a template or start a new document.");
  return api;
}
