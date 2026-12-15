import { templateTag, type TemplateBinding, type ParagraphContent } from "@onodocs/sdk";
import { type DocumentView, type DocumentAttachment } from "@onodocs/canvas";
import type { DocumentSelection, DocumentEdit } from "@onodocs/sdk";
import type { EditorDocument } from "./editor-model.js";
import { editTemplateData } from "./template-editor-data.js";

interface MergeField { readonly name: string; readonly label: string; readonly value?: string; readonly type?: string; readonly min?: string; readonly max?: string; readonly choices?: readonly Readonly<{ value: string; label: string }>[]; }
interface MailingEditor {
  readonly document: EditorDocument | undefined;
  readonly selection: DocumentSelection | undefined;
  execute(command: DocumentEdit): Promise<unknown>;
}
interface MailingsOptions {
  readonly root: ShadowRoot;
  readonly editor: MailingEditor;
  readonly preview: (data: readonly unknown[], index: number, select: (value: number) => void) => Promise<void>;
  readonly merge: (data: readonly unknown[], current: number | undefined, check: boolean) => Promise<number>;
  readonly signal: AbortSignal;
  readonly form: (title: string, fields: readonly MergeField[], submit: (values: Readonly<Record<string, string>>) => Promise<unknown>) => Promise<void>;
  readonly report: (message: string, error?: boolean) => void;
}

export function createMailings(options: MailingsOptions) {
  let recipients: Record<string, unknown>[] = [], index = 0;
  const matched = new Map<string, string>();
  const sample = [{ firstName: "Alex", lastName: "Morgan", company: "Example company", address: "12 Main Street", city: "London", postalCode: "SW1A 1AA", country: "United Kingdom", includeNote: true }];
  function current(): MailingEditor { const editor = options.editor; if (!editor.document) throw new Error("Open a document first."); return editor; }
  function records(): Record<string, unknown>[] { if (!recipients.length) throw new Error("Choose recipients before previewing or merging."); return recipients; }
  function choices(): { value: string; label: string }[] {
    const keys = new Set(recipients.flatMap(record => Object.keys(record)));
    return [...keys].sort().map(value => ({ value, label: value }));
  }

  async function editRecipients(): Promise<void> {
    const result = await editTemplateData(options.root, recipients.length ? recipients : sample, options.signal, { title: "Mail merge recipients", collectionLabel: "Recipients", description: "Edit recipient values or paste a JSON array. Each record creates one document. Data stays in this browser session.", validate(value) {
      if (!Array.isArray(value) || !value.length || value.some(record => !record || typeof record !== "object" || Array.isArray(record))) throw new TypeError("Enter a nonempty array of recipient objects.");
    } });
    if (result) { recipients = result.value as Record<string, unknown>[]; index = Math.min(index, recipients.length - 1); options.report(`${recipients.length} recipients ready. Insert merge fields, then preview the results.`); }
  }
  async function insertField(rule = false): Promise<void> {
    const fields = choices(); if (!fields.length) throw new Error("Choose recipients before inserting a merge field.");
    const selection = current().selection; if (!selection) throw new Error("Place the cursor where the field should go.");
    await options.form(rule ? "Conditional content" : "Insert merge field", [{ name: "field", label: rule ? "Show selected content when this field has a value" : "Recipient field", choices: fields, value: fields[0]!.value }, ...rule ? [{ name: "scope", label: "Apply to", value: "selection", choices: [{ value: "selection", label: "Selected text" }, { value: "paragraph", label: "Selected paragraphs" }, { value: "row", label: "Table row" }] }] : [{ name: "format", label: "Display as", value: "text", choices: [{ value: "text", label: "Text" }, { value: "number", label: "Number" }, { value: "date", label: "Date" }] }]], async values => {
      if (rule && selection.start.paragraphId === selection.end.paragraphId && selection.start.offset === selection.end.offset && values.scope === "selection") throw new Error("Select the text to show conditionally before adding a rule.");
      const binding: TemplateBinding = rule ? { kind: "if", path: [values.field!] } : { kind: "value", path: [values.field!], ...values.format === "text" ? {} : { format: { kind: values.format as "number" | "date" } } };
      await current().execute({ kind: "contentControl", action: "wrap", selection, scope: rule ? values.scope as "selection" | "paragraph" | "row" : "selection", tag: templateTag(binding), title: `«${values.field}»` });
      options.report(rule ? "Conditional content added." : "Merge field added. Preview with recipient values to check the result.");
    });
  }
  async function insertBlock(greeting: boolean): Promise<void> {
    const fields = choices(); if (!fields.length) throw new Error("Choose recipients before inserting an address or greeting.");
    const selection = current().selection; if (!selection) throw new Error("Place the cursor where the block should go.");
    const roles = greeting ? [["firstName", "First name"], ["lastName", "Last name"]] : [["firstName", "First name"], ["lastName", "Last name"], ["company", "Company"], ["address", "Address"], ["city", "City"], ["postalCode", "Postal code"], ["country", "Country"]];
    const defaults = new Set(fields.map(field => field.value));
    await options.form(greeting ? "Greeting line" : "Address block", [...roles.map(([name, label]) => ({ name: name!, label: label!, choices: [{ value: "", label: "Do not include" }, ...fields], value: matched.get(name!) ?? (defaults.has(name!) ? name! : "") })), ...greeting ? [{ name: "greeting", label: "Greeting", value: "Dear" }, { name: "punctuation", label: "Punctuation", value: ",", choices: [{ value: ",", label: "Comma" }, { value: ":", label: "Colon" }, { value: "", label: "None" }] }] : [{ name: "nameOrder", label: "Name order", value: "first", choices: [{ value: "first", label: "First name Last name" }, { value: "last", label: "Last name, First name" }] }]], async values => {
      const field = (role: string): ParagraphContent["runs"][number][] => values[role] ? [{ text: `«${values[role]}»`, contentControl: { tag: templateTag({ kind: "value", path: [values[role]!] }), title: `${greeting ? "Greeting line" : "Address block"}: ${roles.find(([name]) => name === role)![1]}` } }] : [];
      function line(roles: readonly string[], separator = " "): ParagraphContent["runs"][number][] { return roles.flatMap(field).flatMap((run, index) => index ? [{ text: separator }, run] : [run]); }
      let lines: ParagraphContent["runs"][];
      if (greeting) { const names = line(["firstName", "lastName"]); if (!names.length) throw new Error("Choose at least one name field."); lines = [[...values.greeting?.trim() ? [{ text: values.greeting.trim() + " " }] : [], ...names, { text: values.punctuation ?? "" }]]; }
      else lines = [line(values.nameOrder === "last" ? ["lastName", "firstName"] : ["firstName", "lastName"], values.nameOrder === "last" ? ", " : " "), field("company"), field("address"), line(["city", "postalCode"]), field("country")].filter(runs => runs.length);
      if (!lines.length) throw new Error("Choose at least one recipient field.");
      await current().execute({ kind: "paste", selection, paragraphs: [...lines, ...greeting ? [] : [[]]].map(runs => ({ runs, properties: { spacingAfter: 0, spacingBefore: 0, spacingAfterAuto: false, spacingBeforeAuto: false } })) });
      for (const [role] of roles) matched.set(role!, values[role!]!);
      options.report(greeting ? "Greeting line inserted. Its name fields remain editable." : "Address block inserted. Preview to review your recipient address format.");
    });
  }
  async function matchFields(): Promise<void> {
    const available = choices(); if (!available.length) throw new Error("Choose recipients before matching fields.");
    const controls = current().document!.content.contentControls().all().flatMap(control => {
      if (!control.tag?.startsWith("onodocs:")) return [];
      try { const binding = JSON.parse(control.tag.slice(8)) as TemplateBinding; return "path" in binding && binding.path?.length === 1 ? [{ control, binding, path: binding.path[0]! }] : []; } catch { return []; }
    });
    const paths = [...new Set(controls.map(item => item.path))];
    if (!paths.length) paths.push("firstName", "lastName", "company", "address", "city", "postalCode", "country");
    await options.form("Match fields", paths.map((path, index) => ({ name: String(index), label: path, choices: [{ value: "", label: "Choose recipient field" }, ...available], value: matched.get(path) ?? (available.some(field => field.value === path) ? path : "") })), async values => {
      const changes = new Map(paths.map((path, index) => [path, values[String(index)]!]));
      for (const item of controls) if (!changes.get(item.path)) throw new Error(`Choose a recipient field for ${item.path}.`);
      const commands = controls.filter(item => changes.get(item.path) !== item.path).map(item => ({ kind: "contentControl" as const, action: "update" as const, controlId: item.control.id, tag: templateTag({ ...item.binding, path: [changes.get(item.path)!] } as TemplateBinding) }));
      if (commands.length) await current().execute({ kind: "batch", commands });
      for (const [path, value] of changes) matched.set(path, value);
      options.report(`${commands.length} document fields updated. Matches also apply to new address and greeting blocks.`);
    });
  }
  async function preview(target = index): Promise<void> {
    const data = records();
    index = Math.max(0, Math.min(data.length - 1, target));
    await options.preview(data, index, value => { index = value; });
  }
  async function find(): Promise<void> {
    records(); await options.form("Find recipient", [{ name: "search", label: "Name or value" }], async values => {
      const search = values.search?.trim().toLocaleLowerCase(); if (!search) throw new Error("Enter a name or value.");
      const target = recipients.findIndex(record => Object.values(record).some(value => String(value).toLocaleLowerCase().includes(search)));
      if (target < 0) throw new Error("No recipient matches that value."); index = target; options.report(`Recipient ${index + 1} selected. Choose Preview results to view the document.`);
    });
  }
  async function finish(check = false): Promise<void> {
    const data = records();
    await options.form(check ? "Check merge results" : "Finish & Merge", [{ name: "scope", label: "Recipients", value: "all", choices: [{ value: "all", label: `All ${data.length} recipients` }, { value: "current", label: `Current recipient (${index + 1})` }] }], async values => {
      const count = await options.merge(data, values.scope === "current" ? index : undefined, check);
      options.report(check ? `${count} documents generated successfully. Preview to review their content before downloading.` : `${count} merged documents downloaded.`);
    });
  }
  return [
    { id: "merge:start", label: "Start mail merge", icon: "merge:start", execute: editRecipients },
    { id: "merge:recipients", label: "Select recipients", icon: "merge:recipients", execute: editRecipients },
    { id: "merge:edit", label: "Edit recipient list", icon: "merge:edit", execute: editRecipients },
    { id: "merge:address", label: "Address block", icon: "merge:address", execute: () => insertBlock(false) },
    { id: "merge:greeting", label: "Greeting line", icon: "merge:greeting", execute: () => insertBlock(true) },
    { id: "merge:match", label: "Match fields", icon: "merge:match", execute: matchFields },
    { id: "merge:field", label: "Insert merge field", icon: "merge:field", execute: () => insertField() },
    { id: "merge:rules", label: "Rules", icon: "review:filters", execute: () => insertField(true) },
    { id: "merge:preview", label: "Preview results", icon: "find", execute: () => preview() },
    { id: "merge:first", label: "First recipient", icon: "merge:first", execute: () => preview(0) },
    { id: "merge:previous", label: "Previous recipient", icon: "review:previousComment", execute: () => preview(index - 1) },
    { id: "merge:number", label: "Recipient number", icon: "pageNumber", execute: () => options.form("Recipient number", [{ name: "number", label: "Recipient number", type: "number", min: "1", max: String(records().length), value: String(index + 1) }], async values => { const value = Number(values.number); if (!Number.isInteger(value) || value < 1 || value > recipients.length) throw new Error("Choose a recipient in the list."); index = value - 1; options.report(`Recipient ${value} selected. Choose Preview results to view the document.`); }) },
    { id: "merge:next", label: "Next recipient", icon: "review:nextComment", execute: () => preview(index + 1) },
    { id: "merge:last", label: "Last recipient", icon: "merge:last", execute: () => preview(records().length - 1) },
    { id: "merge:find", label: "Find recipient", icon: "find", execute: find },
    { id: "merge:check", label: "Check for errors", icon: "merge:check", execute: () => finish(true) },
    { id: "merge:finish", label: "Finish & Merge", icon: "merge:finish", execute: () => finish() },
  ];
}

export function highlightMergeFields(doc: EditorDocument, view: DocumentView): DocumentAttachment[] {
  return doc.content.contentControls().all().filter(control => control.tag?.startsWith("onodocs:")).flatMap(control => doc.geometry.fragments(control).map(fragment => {
    const marker = document.createElement("span"); marker.className = "merge-field-highlight"; marker.setAttribute("aria-hidden", "true");
    Object.assign(marker.style, { display: "block", background: "#ffd54d40", outline: "1px solid #c8952780" });
    return view.attach(marker, { anchor: fragment, interactive: false });
  }));
}
