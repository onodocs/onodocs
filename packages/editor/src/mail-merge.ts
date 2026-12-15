import { openDocument, openTemplate, type BrowserOptions } from "@onodocs/sdk/browser";
import { createDocument } from "@onodocs/canvas";
import type { DocumentSnapshot } from "@onodocs/sdk";

export function mailMerge(options: { readonly root: ShadowRoot; readonly document: BrowserOptions | undefined; readonly signal: AbortSignal; capture(): Promise<DocumentSnapshot> }) {
  async function source() { return openTemplate(await options.capture(), { ...options.document, signal: options.signal }); }
  function download(bytes: Uint8Array<ArrayBuffer>, name: string): void {
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })), anchor = document.createElement("a");
    anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function merge(data: readonly unknown[], current: number | undefined, check: boolean): Promise<number> {
    const template = await source();
    try {
      let count = 0;
      for (const [index, record] of data.entries()) {
        if (current !== undefined && current !== index) continue;
        if (check) await template.instantiate(record, { signal: options.signal });
        else download(await template.generate(record, { signal: options.signal }), `merged-${index + 1}.docx`);
        count++;
      }
      return count;
    } finally { template.dispose(); }
  }
  async function preview(data: readonly unknown[], index: number, select: (value: number) => void) {
    const template = await source();
    const dialog = document.createElement("dialog"), style = document.createElement("style"), heading = document.createElement("h2"), navigation = document.createElement("div"), count = document.createElement("span"), number = document.createElement("input"), viewport = document.createElement("div"), error = document.createElement("p"), actions = document.createElement("div");
    dialog.ariaLabel = "Mail merge preview"; dialog.className = "merge-preview"; heading.textContent = "Preview results"; error.setAttribute("role", "alert");
    style.textContent = `.merge-preview{width:1000px;max-width:calc(100vw - 24px);padding:18px}.merge-preview .merge-navigation{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;margin:12px 0}.merge-preview .merge-navigation input{width:72px;border:1px solid #ccd3da}.merge-preview .merge-pages{height:55dvh;overflow:auto;background:#eceef1;border:12px solid #eceef1}.merge-preview .dialog-actions{flex-wrap:wrap}.merge-preview .merge-navigation button{min-width:36px}.merge-preview [role=alert]{margin-top:10px}`;
    navigation.className = "merge-navigation"; viewport.className = "merge-pages"; actions.className = "dialog-actions"; number.type = "number"; number.min = "1"; number.max = String(data.length); number.ariaLabel = "Recipient number";
    let rendered: ReturnType<typeof createDocument> | undefined, loaded: Awaited<ReturnType<typeof openDocument>> | undefined, busy = false, closed = false;
    const buttons: HTMLButtonElement[] = [];
    function button(label: string, text: string, action: () => Promise<unknown> | void, parent = navigation): HTMLButtonElement {
      const button = document.createElement("button"); button.type = "button"; button.ariaLabel = label; button.title = label; button.textContent = text; buttons.push(button); parent.append(button);
      button.addEventListener("click", () => { void run(action); }); return button;
    }
    async function run(action: () => Promise<unknown> | void): Promise<void> {
      if (busy || closed) return; busy = true; error.textContent = ""; buttons.forEach(button => button.disabled = true); number.disabled = true;
      try { await action(); } catch (failure) { error.textContent = failure instanceof Error ? failure.message : String(failure); }
      finally { busy = false; buttons.forEach(button => button.disabled = false); number.disabled = false; first.disabled = previous.disabled = index === 0; next.disabled = last.disabled = index === data.length - 1; }
    }
    async function show(target: number): Promise<void> {
      if (!Number.isInteger(target) || target < 0 || target >= data.length) throw new RangeError(`Choose a recipient from 1 to ${data.length}.`);
      const model = await template.instantiate(data[target], { signal: options.signal });
      const nextDocument = await openDocument(model, { ...options.document, signal: options.signal });
      if (closed) { nextDocument.dispose(); return; }
      rendered?.dispose(); loaded?.dispose(); viewport.replaceChildren(); loaded = nextDocument; index = target; select(target);
      rendered = createDocument(loaded, { container: viewport, viewOptions: { zoom: "fit-width" } }); number.value = String(index + 1); count.textContent = `of ${data.length}`; viewport.scrollTop = 0;
    }
    const first = button("First recipient", "|‹", () => show(0)), previous = button("Previous recipient", "‹", () => show(index - 1)); navigation.append(number, count);
    const next = button("Next recipient", "›", () => show(index + 1)), last = button("Last recipient", "›|", () => show(data.length - 1));
    number.addEventListener("change", () => { void run(() => show(Number(number.value) - 1)); });
    button("Download this document", "Download Word", async () => { if (loaded) download(await loaded.save({ signal: options.signal }), `merged-${index + 1}.docx`); }, actions);
    button("Close preview", "Close", () => dialog.close(), actions);
    function close(): void { if (closed) return; closed = true; dialog.close(); rendered?.dispose(); loaded?.dispose(); template.dispose(); dialog.remove(); options.signal.removeEventListener("abort", close); }
    dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); }); dialog.addEventListener("close", close, { once: true }); options.signal.addEventListener("abort", close, { once: true });
    dialog.append(style, heading, navigation, viewport, error, actions); options.root.append(dialog); dialog.showModal(); await run(() => show(index));
  }
  return { preview, merge };
}
