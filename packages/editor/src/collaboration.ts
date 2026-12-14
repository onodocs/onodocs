import { createEditor, type EditorChange, type EditorMode, type EditorOptions, type EditorSynchronization, type WordEditor } from "./editor.js";
import { textBlockId, type DocumentParagraph, type DocumentQuery } from "@onodocs/sdk";
import { previewCollaborationReplay, replayCollaborationChanges, CollaborationAccessError, decodeCollaborationBytes, encodeCollaborationBytes, type CollaborationMutation, type CollaborationOperation, type CollaborationRange, type CollaborationReply, type CollaborationRequest, type CollaborationSnapshot } from "@onodocs/sdk/collaboration";

export interface CollaborationDraft {
  readonly shared: CollaborationSnapshot & { readonly bytes: string };
  readonly user: string;
  readonly mutation: CollaborationMutation;
  readonly bytes: string;
  readonly submitted?: string;
  readonly attempted: boolean;
  readonly later: boolean;
  readonly following?: readonly CollaborationOperation[];
}
export interface CollaborationRecovery {
  read(): Promise<CollaborationDraft | undefined>;
  write(draft: CollaborationDraft): Promise<void>;
  remove(): Promise<void>;
}
export interface CollaborativeEditorOptions {
  readonly container: HTMLElement;
  readonly editor?: Omit<EditorOptions, "container" | "onChange" | "onDraft" | "mode" | "allowedModes" | "readOnly" | "form" | "review">;
  readonly exchange: (request: CollaborationRequest, signal: AbortSignal, local?: Readonly<{ base: string; submitted?: string }>) => Promise<CollaborationReply>;
  readonly subscribe?: (changed: () => void, signal: AbortSignal) => void;
  readonly equivalentSnapshots?: import("@onodocs/sdk/collaboration").CompareSnapshots;
  readonly recovery: CollaborationRecovery;
  readonly onSync?: (room: CollaborativeEditor) => void;
  readonly onError?: (error: unknown) => void;
}
export interface CollaborativeEditor {
  readonly editor: WordEditor;
  readonly state: "connected" | "pending" | "offline" | "conflict" | "forbidden";
  readonly shared: CollaborationSnapshot;
  sync(): Promise<void>;
  exportDraft(): Uint8Array<ArrayBuffer> | undefined;
  useShared(): Promise<void>;
  publishDraft(): Promise<void>;
  dispose(): void;
}

export async function openCollaborativeEditor(options: CollaborativeEditorOptions): Promise<CollaborativeEditor> {
  const session = crypto.randomUUID(), lifetime = new AbortController();
  let draft = await options.recovery.read(), state: CollaborativeEditor["state"] = draft ? "pending" : "connected", disposed = false, accessRevoked = false;
  let shared: CollaborationSnapshot & { readonly bytes: string };
  try {
    const initial = (await options.exchange({ session }, AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]))).document;
    if (!initial.bytes) throw new Error("The shared document has no content.");
    shared = { ...initial, bytes: initial.bytes };
  } catch (error) { if (!draft) throw error; shared = draft.shared; accessRevoked = error instanceof CollaborationAccessError; state = accessRevoked ? "forbidden" : "offline"; options.onError?.(error); }
  if (draft && draft.user !== shared.identity.id) throw new Error("This recovery store belongs to another user. Export or resolve that user's draft before opening it.");
  const host = document.createElement("section"), status = document.createElement("p"), members = document.createElement("p"), actions = document.createElement("div"), editorHost = document.createElement("div");
  host.className = "onodocs-collaboration"; status.setAttribute("role", "status"); members.setAttribute("aria-label", "People in this document");
  host.append(status, members, actions, editorHost); options.container.append(host);
  const modes = (): EditorMode[] => accessRevoked ? ["view"] : shared.identity.role === "edit" ? ["edit", "review", "view"] : shared.identity.role === "review" ? ["review", "view"] : ["view"];
  function newDraft(bytes: string, operations?: readonly CollaborationOperation[]): CollaborationDraft {
    return {
      shared, bytes, user: shared.identity.id, attempted: false, later: false,
      mutation: { user: shared.identity.id, id: crypto.randomUUID(), base: shared.token, checkpoint: shared.checkpoint, ...(operations ? { operations } : { snapshot: bytes }) },
    };
  }
  function follow(previous: CollaborationDraft, bytes: string, operation?: CollaborationOperation): CollaborationDraft {
    const { following, ...pending } = previous;
    const tail = operation && (!previous.later || following) ? appendOperation(following ?? [], operation) : undefined;
    return { ...pending, submitted: previous.submitted ?? previous.bytes, bytes, later: true, ...(tail && { following: tail }) };
  }
  let changes = Promise.resolve();
  function updateDraft(action: () => Promise<void>): Promise<void> {
    const next = changes.then(action);
    changes = next.catch(() => {});
    return next;
  }
  const undoDrafts: (CollaborationDraft | undefined)[] = [], redoDrafts: (CollaborationDraft | undefined)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined, due = Infinity, syncing = false;
  function schedule(delay: number): void {
    const deadline = performance.now() + delay;
    if (disposed || due <= deadline) return;
    due = deadline;
    if (syncing) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void runSync(); }, delay);
  }
  const editor = createEditor({ ...options.editor, container: editorHost, ...(options.onError ? { onError: options.onError } : {}), toolbar: options.editor?.toolbar ?? ["save", "pdf", "find", "mode", "bold", "italic", "underline", "font", "size", "alignment", "review"], mode: modes()[0]!, allowedModes: modes(), review: { identity: () => ({ author: shared.identity.name, date: new Date().toISOString() }) }, onDraft(current, change, snapshot) {
    const operation = toOperation(change, current);
    if (options.subscribe) schedule(400);
    return updateDraft(async () => {
      const bytes = encodeCollaborationBytes(await snapshot);
      const previous = draft;
      if (change.history) {
        const from = change.history === "undo" ? undoDrafts : redoDrafts, to = change.history === "undo" ? redoDrafts : undoDrafts;
        const known = from.length > 0, restored = from.pop(); to.push(previous);
        draft = previous?.attempted ? follow(previous, bytes) : !known ? newDraft(bytes) : restored && { ...restored, bytes };
      } else {
        undoDrafts.push(previous); redoDrafts.length = 0;
        if (draft?.attempted) draft = follow(draft, bytes, operation);
        else {
          const operations = operation && !draft?.mutation.snapshot ? appendOperation(draft?.mutation.operations ?? [], operation) : undefined;
          const next = newDraft(bytes, operations);
          draft = draft ? { ...next, shared: draft.shared, mutation: { ...next.mutation, base: draft.mutation.base, checkpoint: draft.mutation.checkpoint } } : next;
        }
      }
      state = draft ? "pending" : "connected"; render();
      try { if (draft) await options.recovery.write(draft); else await options.recovery.remove(); }
      catch (error) { state = "offline"; render(); throw error; }
    });
  } });
  try { await editor.open(decodeCollaborationBytes(draft?.bytes ?? shared.bytes)); } catch (error) { editor.dispose(); host.remove(); throw error; }
  let displayedToken = shared.token;
  const paragraphQueries = new WeakMap<DocumentQuery<"document">, readonly DocumentParagraph[]>();
  function paragraphs() {
    const query = editor.document!.snapshot();
    let result = paragraphQueries.get(query);
    if (!result) { result = query.paragraphs().all(); paragraphQueries.set(query, result); }
    return result;
  }
  function synchronization(bytes?: string): EditorSynchronization | undefined {
    const allowedModes = modes();
    if (bytes || allowedModes.length !== editor.allowedModes.length || allowedModes.some((mode, index) => mode !== editor.allowedModes[index])) return { ...(bytes ? { bytes: decodeCollaborationBytes(bytes), ...(shared.shifts ? { shifts: shared.shifts } : {}) } : {}), allowedModes };
    return undefined;
  }
  function render(): void {
    status.textContent = ({ connected: "All changes saved", pending: "Saving changes", offline: draft ? "Offline. Your draft is retained; reconnect to retry." : "Offline. Reconnect to refresh shared presence.", conflict: "Some edits overlap with another change. Your draft is available to download.", forbidden: draft ? "Permission changed. Your draft is retained for download." : "Access to this shared document is unavailable." })[state];
    members.textContent = accessRevoked ? "" : shared.presence.map(member => `${member.name} (${member.role}${member.selection === undefined ? "" : `, paragraph ${member.selection.start.paragraph + 1}`})`).join(" · ");
    actions.hidden = !draft;
    publish.disabled = accessRevoked || !draft || shared.identity.role !== "edit" || !["conflict", "forbidden"].includes(state);
    editorHost.inert = state === "conflict" || state === "forbidden";
    const overlays = state === "connected" && !draft && displayedToken === shared.token ? shared.presence.flatMap(member => {
      if (member.session === session && member.user === shared.identity.id || member.selection?.token !== displayedToken) return [];
      const range = member.selection, values = paragraphs(), start = values[range.start.paragraph], end = values[range.end.paragraph];
      if (!start || !end) return [];
      let hash = 0; for (const character of member.user) hash = (hash * 31 + character.charCodeAt(0)) | 0;
      return [{ selection: { start: { paragraphId: start.id, offset: range.start.offset }, end: { paragraphId: end.id, offset: range.end.offset } }, label: member.name, color: ["#8b3ab8", "#176d60", "#b34327", "#2556b8", "#a21b65", "#795514"][Math.abs(hash) % 6]! }];
    }) : [];
    editor.view?.setSelectionOverlays(overlays);
  }
  function button(label: string, action: () => void | Promise<void>): HTMLButtonElement {
    const element = document.createElement("button"); element.type = "button"; element.textContent = label;
    element.addEventListener("click", () => { void Promise.resolve().then(action).catch(error => options.onError?.(error)); }); actions.append(element); return element;
  }
  button("Download local draft", () => {
    const bytes = result.exportDraft(); if (!bytes) return;
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })), link = document.createElement("a");
    link.href = url; link.download = "collaboration-draft.docx"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  button("Use shared copy and discard local draft", () => result.useShared());
  const publish = button("Publish local draft over shared copy", () => result.publishDraft());
  let exchangeQueue = Promise.resolve();
  function serialize(action: () => Promise<void>): Promise<void> {
    const next = exchangeQueue.then(action);
    exchangeQueue = next.catch(() => {});
    return next;
  }

  async function synchronize(): Promise<void> {
    if (disposed) return;
    let request: CollaborationRequest | undefined;
    let outgoing: CollaborationDraft | undefined;
    try {
      let prepare: Promise<void> | undefined;
      await editor.synchronize(async () => {
        const caret = editor.selection, query = editor.document!.snapshot();
        prepare = updateDraft(async () => {
          const range = !draft && displayedToken === shared.token ? caret : undefined;
          const start = range && query.paragraphContext(range.start.paragraphId)?.ordinal;
          const end = range && query.paragraphContext(range.end.paragraphId)?.ordinal;
          const selection = range && start !== undefined && end !== undefined ? { token: displayedToken, start: { paragraph: start, offset: range.start.offset }, end: { paragraph: end, offset: range.end.offset } } : undefined;
          if (draft && state !== "conflict" && state !== "forbidden") {
            outgoing = draft = { ...draft, attempted: true };
            await options.recovery.write(draft);
          }
          request = { session, token: outgoing?.mutation.base ?? shared.token, ...(selection ? { selection } : {}), ...(outgoing ? { mutation: outgoing.mutation } : {}) };
        });
        return undefined;
      });
      await prepare;
      if (!request || disposed) return;
      const reply = await options.exchange(request, AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]), {
        base: (outgoing?.shared ?? shared).bytes,
        ...(outgoing && { submitted: outgoing.submitted ?? outgoing.bytes }),
      });
      if (disposed) return;
      if (reply.document.identity.id !== shared.identity.id) throw new CollaborationAccessError();
      const received = { ...reply.document, bytes: reply.document.bytes ?? shared.bytes };
      const saved = reply.status === "saved" ? outgoing : undefined;
      const incoming = saved ? (saved.submitted ?? saved.bytes) !== received.bytes : !draft && received.token !== displayedToken;
      let displayToken: string | undefined;
      let replacementText = incoming && !saved?.later && displayedToken === request.token ? received.replacementText : undefined;
      const accept: Parameters<WordEditor["synchronize"]>[0] = async prepared => {
        const preview = replacementText !== undefined && saved && draft?.later && draft.following
          ? await previewCollaborationReplay(editor.document!, received, draft.following, lifetime.signal, options.equivalentSnapshots) : undefined;
        if (replacementText !== undefined && saved && draft?.later && !preview) {
          replacementText = undefined;
          return;
        }
        accessRevoked = false;
        shared = received;
        if (outgoing && !saved && (reply.status === "conflict" || reply.status === "forbidden")) state = reply.status;
        if (shared.identity.role === "view" && draft) state = "forbidden";
        if (!saved && draft) return synchronization();

        let shifts = shared.shifts;
        if (saved) {
          let pending: CollaborationDraft | undefined;
          if (draft?.later) {
            if (preview) {
              shifts = preview.shifts;
              pending = newDraft(preview.bytes, preview.operations);
            } else if (!prepared) pending = newDraft(draft.bytes, draft.following);
            else {
              const replay = !shared.unreplayable && draft.following && await replayCollaborationChanges(prepared, shared.identity, draft.following, shifts ?? []);
              if (!replay) { state = "conflict"; return synchronization(); }
              shifts = replay.shifts;
              pending = newDraft(encodeCollaborationBytes(await prepared.save({ fields: "preserve" })), replay.operations);
            }
          }
          if (pending) await options.recovery.write(pending);
          else await options.recovery.remove();
          draft = pending;
        }
        state = draft ? "pending" : "connected";
        if (prepared || saved || replacementText !== undefined) {
          undoDrafts.length = redoDrafts.length = 0;
          displayToken = shared.token;
        }
        if (replacementText !== undefined) return { ...synchronization(preview?.bytes ?? shared.bytes), ...(shifts && { shifts }), replacementText, ...(options.equivalentSnapshots && { equivalentSnapshots: options.equivalentSnapshots }) };
        return prepared ? { prepared, allowedModes: modes(), ...(shifts && { shifts }) } : synchronization();
      };
      if (!incoming && (saved || received.token === shared.token) && !accessRevoked && received.identity.role === shared.identity.role) {
        await updateDraft(async () => { await accept(); });
      } else {
        const apply: typeof accept = async prepared => { await changes; return accept(prepared); };
        if (replacementText !== undefined) await editor.synchronize(apply);
        if (replacementText === undefined) {
          const bytes = incoming ? decodeCollaborationBytes(received.bytes) : undefined;
          let needsOpen = true;
          if (bytes && !saved && displayedToken === request.token && !accessRevoked && received.identity.role === shared.identity.role) {
            needsOpen = false;
            await editor.synchronize(async () => {
              await changes;
              if (draft) return accept();
              return {
                ...(received.shifts && { shifts: received.shifts }),
                reviewSnapshot: { bytes, complete(applied) {
                  if (!applied) { needsOpen = true; return; }
                  shared = received; displayToken = received.token; state = "connected";
                  undoDrafts.length = redoDrafts.length = 0;
                } },
              };
            });
          }
          if (needsOpen) await editor.synchronize(apply, bytes);
        }
      }
      if (displayToken) displayedToken = displayToken;
    } catch (error) {
      if (disposed) return;
      accessRevoked ||= error instanceof CollaborationAccessError;
      state = accessRevoked ? "forbidden" : "offline";
      if (accessRevoked) await editor.synchronize(async () => synchronization());
      options.onError?.(error);
    }
    if (!disposed) { render(); options.onSync?.(result); }
  }

  const result: CollaborativeEditor = {
    editor,
    get state() { return state; }, get shared() { return shared; },
    sync() { return serialize(synchronize); },
    exportDraft() { return draft ? decodeCollaborationBytes(draft.bytes) : undefined; },
    useShared() { return serialize(async () => {
      await editor.synchronize(async () => {
        await changes;
        const current = (await options.exchange({ session }, lifetime.signal)).document;
        if (!current.bytes) throw new Error("The shared document has no content.");
        shared = { ...current, bytes: current.bytes }; accessRevoked = false;
        await options.recovery.remove(); draft = undefined; undoDrafts.length = redoDrafts.length = 0; state = "connected"; render(); return synchronization(shared.bytes);
      });
      displayedToken = shared.token; render(); options.onSync?.(result);
    }); },
    publishDraft() { return serialize(async () => {
      await editor.synchronize(async () => {
        await changes;
        if (accessRevoked || !draft || shared.identity.role !== "edit") throw new Error("Publishing a replacement requires edit permission.");
        draft = newDraft(draft.bytes);
        await options.recovery.write(draft); state = "pending"; render(); return undefined;
      });
      await synchronize();
    }); },
    dispose() { if (disposed) return; disposed = true; clearTimeout(timer); lifetime.abort(); editor.dispose(); host.remove(); void options.exchange({ session, leave: true }, AbortSignal.timeout(2000)).catch(() => {}); },
  };
  async function runSync(): Promise<void> {
    if (disposed) return;
    syncing = true;
    due = Infinity;
    try { await result.sync(); } catch (error) { if (!disposed) options.onError?.(error); }
    syncing = false;
    const interval = !options.subscribe || state === "offline" ? 750 : state === "pending" ? 400 : 5000;
    const delay = Math.min(interval, Math.max(0, due - performance.now()));
    due = Infinity;
    schedule(delay);
  }
  if (options.subscribe) {
    options.subscribe(() => schedule(0), lifetime.signal);
    editorHost.addEventListener("pointerup", () => schedule(300), { signal: lifetime.signal });
    editorHost.addEventListener("keyup", event => {
      if (event.key.startsWith("Arrow") || ["Home", "End", "PageUp", "PageDown"].includes(event.key)) schedule(300);
    }, { signal: lifetime.signal });
  }
  render(); schedule(0);
  return result;
}

function appendOperation(operations: readonly CollaborationOperation[], next: CollaborationOperation): CollaborationOperation[] {
  const last = operations.at(-1);
  if (last?.kind === "replace" && next.kind === "replace" && last.paragraph === next.paragraph &&
      last.start === last.end && next.start === next.end && next.start === last.start + last.text.length &&
      next.before === last.before.slice(0, last.start) + last.text + last.before.slice(last.end)) {
    return [...operations.slice(0, -1), { ...last, text: last.text + next.text }];
  }
  return [...operations, next];
}

function toOperation(change: EditorChange, editor: WordEditor): CollaborationOperation | undefined {
  const command = change.edit ?? change.review;
  if (!command) return;
  let range: CollaborationRange | undefined;
  if ("selection" in command && command.selection) {
    const selection = command.selection;
    if (selection.start.paragraphId !== selection.end.paragraphId) return;
    const id = selection.start.paragraphId;
    const paragraph = change.before?.paragraphContext(id)?.ordinal ?? change.paragraphs?.findIndex(value => value.id === id) ?? -1;
    if (paragraph < 0) return;
    const original = change.before?.get(id) ?? change.paragraphs?.[paragraph];
    if (original?.kind !== "paragraph") return;
    const blockId = change.edit?.kind === "replace" && editor.document && textBlockId(editor.document, original);
    range = { paragraph, ...(blockId && { blockId }), before: original.text, start: selection.start.offset, end: selection.end.offset };
  }
  if (change.edit?.kind === "replace" && range && !change.edit.formatting && !/[\r\n]/.test(change.edit.text)) return { kind: "replace", ...range, text: change.edit.text };
  if (change.review && ["trackedReplace", "comment", "reply", "resolveCommentThread", "deleteCommentThread", "revision", "trackChanges"].includes(change.review.kind)) return { kind: "review", command: change.review, ...(range ? { range } : {}) };
  return undefined;
}

export function createCollaborationRecovery(key: string): CollaborationRecovery {
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("onodocs-collaboration");
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  async function access(write: boolean, action: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("drafts", write ? "readwrite" : "readonly"), request = action(transaction.objectStore("drafts"));
      transaction.oncomplete = () => resolve(request.result); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error);
    });
  }
  let files: { bytes: string; blob: Blob }[] = [];
  function pack({ bytes, shared, submitted, mutation: { snapshot, ...mutation }, ...draft }: CollaborationDraft) {
    const active: typeof files = [];
    function binary(value: string) {
      if (value.length < 1024 * 1024) return value;
      const file = files.find(item => item.bytes === value) ?? active.find(item => item.bytes === value)
        ?? { bytes: value, blob: new Blob([decodeCollaborationBytes(value)]) };
      active.push(file);
      return file.blob;
    }
    const stored = {
      ...draft, bytes: binary(bytes), shared: { ...shared, bytes: binary(shared.bytes) },
      ...(submitted && { submitted: binary(submitted) }),
      mutation: { ...mutation, ...(snapshot && { snapshot: binary(snapshot) }) },
    };
    files = active;
    return stored;
  }
  async function unpack(value: string | Blob) {
    return typeof value === "string" ? value : encodeCollaborationBytes(new Uint8Array(await value.arrayBuffer()));
  }
  return {
    async read() {
      const stored = await access(false, store => store.get(key)) as ReturnType<typeof pack> | undefined;
      if (!stored) return;
      const { bytes, shared, submitted, mutation: { snapshot, ...mutation }, ...draft } = stored;
      return {
        ...draft, bytes: await unpack(bytes), shared: { ...shared, bytes: await unpack(shared.bytes) },
        ...(submitted && { submitted: await unpack(submitted) }),
        mutation: { ...mutation, ...(snapshot && { snapshot: await unpack(snapshot) }) },
      };
    },
    async write(draft) { await access(true, store => store.put(pack(draft), key)); },
    async remove() { files = []; await access(true, store => store.delete(key)); },
  };
}

export function createCollaborationTransport(url: string, fetcher: typeof fetch = fetch): CollaborativeEditorOptions["exchange"] {
  return async (request, signal) => {
    const response = await fetcher(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store", body: JSON.stringify(request), signal });
    if (response.status === 403) throw new CollaborationAccessError();
    if (!response.ok) throw new Error(`Collaboration request failed (${response.status}).`);
    return await response.json() as CollaborationReply;
  };
}
