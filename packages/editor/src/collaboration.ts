import { createEditor, type EditorMode, type EditorOptions, type WordEditor } from "./editor.js";
import {
  CollaborationAccessError, decodeCollaborationMessage, encodeCollaborationMessage, journalOrdinal,
  type CollaborationCheckpoint, type CollaborationIdentity, type CollaborationMutation, type CollaborationReply,
  type CollaborationRequest, type CollaborationState, type JournalStep,
} from "@onodocs/sdk/collaboration";

export interface CollaborationDraft {
  readonly revision: number;
  readonly identity: CollaborationIdentity;
  readonly attempted?: CollaborationMutation;
  readonly pending: readonly JournalStep[];
}
export interface CollaborationRecovery {
  read(): Promise<(CollaborationDraft & { checkpoint: CollaborationCheckpoint; committed: readonly JournalStep[] }) | undefined>;
  initialize(checkpoint: CollaborationCheckpoint, document: CollaborationState, committed: readonly JournalStep[]): Promise<void>;
  append(steps: readonly JournalStep[]): Promise<void>;
  advance(draft: CollaborationDraft, committed: readonly JournalStep[]): Promise<void>;
  remove(): Promise<void>;
}
export interface CollaborativeEditorOptions {
  readonly container: HTMLElement;
  readonly editor?: Omit<EditorOptions, "container" | "onTransaction" | "journalAllocation" | "mode" | "allowedModes" | "readOnly" | "form" | "review">;
  readonly exchange: (request: CollaborationRequest, signal: AbortSignal) => Promise<CollaborationReply>;
  readonly subscribe?: (changed: () => void, signal: AbortSignal) => void;
  readonly recovery: CollaborationRecovery;
  readonly onSync?: (room: CollaborativeEditor) => void;
  readonly onError?: (error: unknown) => void;
}
export interface CollaborativeEditor {
  readonly editor: WordEditor;
  readonly state: "connected" | "pending" | "offline" | "conflict" | "forbidden";
  readonly shared: CollaborationState;
  sync(): Promise<void>;
  exportDraft(): Promise<Uint8Array<ArrayBuffer> | undefined>;
  useShared(): Promise<void>;
  publishDraft(): Promise<void>;
  dispose(): void;
}

async function initialState(options: CollaborativeEditorOptions, session: string) {
  const stored = await options.recovery.read();
  const dirty = stored && (stored.attempted || stored.pending.length);
  let reply: CollaborationReply;
  try {
    reply = await options.exchange({ session, ...(dirty && { revision: stored.revision }) }, AbortSignal.timeout(15000));
  } catch (error) {
    if (!stored) throw error;
    options.onError?.(error);
    return { ...stored, shared: { identity: stored.identity, revision: stored.revision, presence: [] },
      state: error instanceof CollaborationAccessError ? "forbidden" as const : "offline" as const };
  }
  const shared = reply.document;
  if (stored && stored.identity.id !== shared.identity.id) throw new Error("This recovery store belongs to another user.");
  if (dirty) return { ...stored, shared, state: shared.identity.role === "view" ? "forbidden" as const : "pending" as const };
  if (!reply.checkpoint || reply.status !== "current") throw new Error("The shared document is missing its checkpoint.");
  await options.recovery.initialize(reply.checkpoint, shared, reply.operations);
  return { checkpoint: reply.checkpoint, revision: shared.revision, committed: reply.operations,
    attempted: undefined, pending: [], shared, state: "connected" as const };
}

export async function openCollaborativeEditor(options: CollaborativeEditorOptions): Promise<CollaborativeEditor> {
  const session = crypto.randomUUID(), lifetime = new AbortController();
  const opening = await initialState(options, session);
  let { shared, revision: base, attempted } = opening;
  let state: CollaborativeEditor["state"] = opening.state, ready = false, disposed = false, accessRevoked = state === "forbidden";
  let pending = [...opening.pending];
  const hasDraft = () => !!attempted || pending.length > 0;
  function allocation() {
    const version = (attempted?.base ?? base) + (attempted ? 2 : 1);
    return { version, ordinal: journalOrdinal(pending, version) };
  }
  let cursor = allocation();
  let writes = Promise.resolve();
  function persist(action: () => Promise<void>) {
    const operation = writes.then(action);
    writes = operation.catch(() => { state = "offline"; if (ready && !disposed) render(); });
    return operation;
  }
  // Spec: spec/features/document-collaboration.md#delivery-and-recovery
  function persistAttempt() {
    const draft = { identity: shared.identity, revision: base, ...(attempted && { attempted }), pending: pending.slice() };
    return persist(() => options.recovery.advance(draft, []));
  }
  const host = document.createElement("section"), status = document.createElement("p"), members = document.createElement("p"), actions = document.createElement("div"), editorHost = document.createElement("div");
  host.className = "onodocs-collaboration"; status.setAttribute("role", "status"); members.setAttribute("aria-label", "People in this document");
  host.append(status, members, actions, editorHost); options.container.append(host);
  const modes = (): EditorMode[] => accessRevoked ? ["view"] : shared.identity.role === "edit" ? ["edit", "review", "view"] : shared.identity.role === "review" ? ["review", "view"] : ["view"];
  let timer: ReturnType<typeof setTimeout> | undefined, due = Infinity, syncing = false;
  function schedule(delay: number): void {
    const deadline = performance.now() + delay;
    if (disposed || due <= deadline) return;
    due = deadline;
    if (syncing) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void runSync(); }, delay);
  }
  const editor = createEditor({
    ...options.editor, document: { ...options.editor?.document, revisionView: "accepted", updateFields: false }, container: editorHost, ...(options.onError ? { onError: options.onError } : {}),
    toolbar: options.editor?.toolbar ?? ["save", "pdf", "find", "mode", "undo", "redo", "bold", "italic", "underline", "font", "size", "alignment", "review"],
    mode: modes()[0]!, allowedModes: modes(), review: { identity: () => ({ author: shared.identity.name, date: new Date().toISOString() }) },
    journalAllocation: () => cursor,
    onTransaction({ operations }) {
      pending.push(...operations);
      if (state === "connected") { state = "pending"; if (ready) render(); }
      if (ready) schedule(400);
      return persist(() => options.recovery.append(operations));
    },
  });
  try {
    await editor.open(opening.checkpoint.bytes, undefined, {
      ...(opening.checkpoint.identities && { identities: opening.checkpoint.identities }),
      operations: [...opening.committed, ...attempted?.operations ?? [], ...pending],
    });
  } catch (error) { editor.dispose(); host.remove(); throw error; }
  function render(): void {
    const draft = hasDraft();
    status.textContent = ({ connected: "All changes saved", pending: "Saving changes", offline: draft ? "Offline. Your draft is retained; reconnect to retry." : "Offline. Reconnect to refresh shared presence.", conflict: "Some edits overlap with another change. Your draft is available to download.", forbidden: draft ? "Permission changed. Your draft is retained for download." : "Access to this shared document is unavailable." })[state];
    members.textContent = accessRevoked ? "" : shared.presence.map(member => `${member.name} (${member.role}${member.selection === undefined ? "" : `, paragraph ${member.selection.start.paragraph + 1}`})`).join(" · ");
    actions.hidden = !draft;
    publish.disabled = accessRevoked || !draft || shared.identity.role !== "edit" || !["conflict", "forbidden"].includes(state);
    editorHost.inert = state === "conflict" || state === "forbidden";
    const overlays = state === "connected" && !draft && base === shared.revision ? shared.presence.flatMap(member => {
      if (member.session === session && member.user === shared.identity.id || member.selection?.revision !== base) return [];
      const range = member.selection, values = editor.document!.snapshot().paragraphs(), start = values.at(range.start.paragraph), end = values.at(range.end.paragraph);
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
  button("Download local draft", async () => {
    const bytes = await result.exportDraft(); if (!bytes) return;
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

  function selection() {
    if (hasDraft() || base !== shared.revision || !editor.selection) return;
    const { start, end } = editor.selection, query = editor.document!.snapshot();
    const first = query.paragraphContext(start.paragraphId)?.ordinal, last = query.paragraphContext(end.paragraphId)?.ordinal;
    if (first === undefined || last === undefined) return;
    return { revision: base, start: { paragraph: first, offset: start.offset }, end: { paragraph: last, offset: end.offset } };
  }
  async function synchronize(replace = false): Promise<void> {
    if (disposed) return;
    try {
      let request: CollaborationRequest | undefined;
      let persisted: Promise<void> | undefined;
      await editor.synchronize(async () => {
        const send = replace || state !== "conflict" && state !== "forbidden";
        if (replace || send && !attempted && pending.length) {
          const operations = attempted ? [...attempted.operations, ...pending] : pending;
          attempted = { id: crypto.randomUUID(), user: shared.identity.id, base: replace ? shared.revision : base,
            ...(replace && { replaceAfter: base }), operations };
          pending = [];
          cursor = allocation();
        }
        const mutation = send ? attempted : undefined, caret = selection();
        request = { session, revision: mutation?.base ?? base, ...(caret && { selection: caret }), ...(mutation && { mutation }) };
        if (mutation) persisted = persistAttempt();
        return;
      });
      if (persisted) await persisted;
      if (!request || disposed) return;
      const outgoing = request.mutation;
      const reply = await options.exchange(request, AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]));
      if (disposed) return;
      if (reply.document.identity.id !== shared.identity.id) throw new CollaborationAccessError();
      accessRevoked = false;
      shared = reply.document;
      const saved = reply.status === "saved" ? outgoing : undefined;
      const forbidden = reply.status === "forbidden" || shared.identity.role === "view" && hasDraft() && (!saved || pending.length);
      if (!saved && (forbidden || reply.status === "conflict" || state === "conflict" || attempted && !outgoing)) {
        state = forbidden ? "forbidden" : "conflict";
        await editor.synchronize(async () => ({ allowedModes: modes() }));
      } else if (saved && !reply.operations.length && saved.replaceAfter === undefined && modes()[0] === editor.allowedModes[0]) {
        const draft = { identity: shared.identity, revision: shared.revision, pending: pending.slice() };
        await persist(() => options.recovery.advance(draft, saved.operations));
        base = shared.revision; attempted = undefined;
        state = pending.length ? "pending" : "connected";
      } else if (shared.revision !== base || saved) {
        await editor.synchronize(async () => ({
          allowedModes: modes(), operations: reply.operations,
          journal: {
            remoteStart: 0, pending: saved || !attempted ? pending.slice() : [...attempted.operations, ...pending],
            versions: { base: reply.acknowledged ?? base, head: shared.revision },
            async complete(operations) {
              if (!operations) { state = "conflict"; return; }
              const confirmed = saved ? [...saved.operations, ...reply.operations] : reply.operations;
              const draft = { identity: shared.identity, revision: shared.revision, pending: operations };
              await persist(() => options.recovery.advance(draft, confirmed));
              base = shared.revision; pending = operations; attempted = undefined;
              cursor = allocation();
              state = pending.length ? forbidden ? "forbidden" : "pending" : "connected";
            },
          },
        }));
      } else {
        state = hasDraft() ? "pending" : "connected";
        const allowedModes = modes();
        if (allowedModes[0] !== editor.allowedModes[0]) await editor.synchronize(async () => ({ allowedModes }));
      }
    } catch (error) {
      if (disposed) return;
      accessRevoked ||= error instanceof CollaborationAccessError;
      state = accessRevoked ? "forbidden" : "offline";
      if (accessRevoked) await editor.synchronize(async () => ({ allowedModes: modes() }));
      options.onError?.(error);
    }
    if (!disposed) { render(); options.onSync?.(result); }
  }

  const result: CollaborativeEditor = {
    editor,
    get state() { return state; }, get shared() { return shared; },
    sync() { return serialize(synchronize); },
    async exportDraft() { return hasDraft() ? editor.save() : undefined; },
    useShared() { return serialize(async () => {
      const reply = await options.exchange({ session }, lifetime.signal);
      const { checkpoint, operations } = reply;
      if (reply.document.identity.id !== shared.identity.id) throw new CollaborationAccessError();
      if (!checkpoint || reply.status !== "current") throw new Error("The shared document has no checkpoint.");
      await editor.open(checkpoint.bytes, undefined, { operations, ...(checkpoint.identities && { identities: checkpoint.identities }) });
      await persist(() => options.recovery.initialize(checkpoint, reply.document, operations));
      shared = reply.document; base = shared.revision; accessRevoked = false; attempted = undefined; pending = []; cursor = allocation();
      await editor.synchronize(async () => ({ allowedModes: modes() }));
      state = "connected"; render(); options.onSync?.(result);
    }); },
    publishDraft() { return serialize(async () => {
      if (accessRevoked || !hasDraft() || shared.identity.role !== "edit" || !["conflict", "forbidden"].includes(state))
        throw new Error("Publishing a replacement requires an unresolved draft and edit permission.");
      await synchronize(true);
    }); },
    dispose() {
      if (disposed) return;
      disposed = true; clearTimeout(timer); lifetime.abort(); editor.dispose(); host.remove();
      void options.exchange({ session, leave: true }, AbortSignal.timeout(2000)).catch(() => {});
    },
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
  ready = true; render(); schedule(0);
  return result;
}

export function createCollaborationRecovery(key: string): CollaborationRecovery {
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("onodocs-journal");
    request.onupgradeneeded = () => {
      for (const name of ["checkpoint", "sessions", "committed", "pending"]) request.result.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const range = IDBKeyRange.bound([key, 0], [key, Infinity]);
  let sequence = 0;
  async function access<T>(names: string[], mode: IDBTransactionMode, action: (store: (name: string) => IDBObjectStore) => () => T): Promise<T> {
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(names, mode);
      transaction.onabort = () => reject(transaction.error);
      try {
        const result = action(name => transaction.objectStore(name));
        transaction.oncomplete = () => { try { resolve(result()); } catch (error) { reject(error); } };
      } catch (error) { transaction.abort(); reject(error); }
    });
  }
  const stores = ["checkpoint", "sessions", "committed", "pending"];
  return {
    read: () => access(stores, "readonly", store => {
      const source = store("checkpoint").get(key), metadata = store("sessions").get(key);
      const committed = store("committed").getAll(range), pending = store("pending").getAll(range);
      return () => {
        if (!metadata.result) return;
        sequence = pending.result.length;
        return { ...metadata.result, checkpoint: source.result, committed: committed.result.flat(), pending: pending.result.flat() };
      };
    }),
    initialize(checkpoint, { identity, revision }, operations) {
      return access(stores, "readwrite", store => {
        store("checkpoint").put(checkpoint, key);
        store("sessions").put({ identity, revision }, key);
        store("committed").delete(range); store("pending").delete(range);
        if (operations.length) store("committed").put(operations, [key, revision]);
        return () => { sequence = 0; };
      });
    },
    append(steps) {
      return access(["pending"], "readwrite", store => {
        store("pending").add(steps, [key, sequence]);
        return () => { sequence++; };
      });
    },
    advance({ pending, ...metadata }, committed) {
      return access(["sessions", "committed", "pending"], "readwrite", store => {
        store("sessions").put(metadata, key);
        if (committed.length) store("committed").add(committed, [key, metadata.revision]);
        store("pending").delete(range);
        if (pending.length) store("pending").put(pending, [key, 0]);
        return () => { sequence = pending.length ? 1 : 0; };
      });
    },
    remove: () => access(stores, "readwrite", store => {
      store("checkpoint").delete(key); store("sessions").delete(key);
      store("committed").delete(range); store("pending").delete(range);
      return () => { sequence = 0; };
    }),
  };
}

export function createCollaborationTransport(url: string, fetcher: typeof fetch = fetch): CollaborativeEditorOptions["exchange"] {
  return async (request, signal) => {
    const response = await fetcher(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store", body: encodeCollaborationMessage(request), signal });
    if (response.status === 403) throw new CollaborationAccessError();
    if (!response.ok) throw new Error(`Collaboration request failed (${response.status}).`);
    return decodeCollaborationMessage<CollaborationReply>(await response.text());
  };
}
