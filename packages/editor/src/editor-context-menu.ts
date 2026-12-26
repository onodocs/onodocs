import type { DocumentCell, DocumentImage, DocumentLink, DocumentSelection } from "@onodocs/sdk";
import { editorIcons } from "./editor-icons.js";

export interface EditorMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly disabled?: boolean;
  run(): void | Promise<void>;
}
export interface EditorContextMenu {
  readonly x: number;
  readonly y: number;
  readonly target: Readonly<{ cell?: DocumentCell; image?: DocumentImage; link?: DocumentLink }>;
  readonly selection: DocumentSelection | undefined;
  readonly selectedText: string;
  readonly groups: readonly (readonly EditorMenuItem[])[];
}
export interface EditorContextMenuOptions {
  readonly items?: (menu: EditorContextMenu) => EditorContextMenu["groups"];
  readonly render?: (menu: EditorContextMenu) => void;
}

export function showContextMenu(root: ShadowRoot, { x, y, groups }: EditorContextMenu, run: (item: EditorMenuItem) => void, focus: () => void, lifetime: AbortSignal): void {
  if (!groups.length) return;
  const closed = new AbortController(), signal = AbortSignal.any([closed.signal, lifetime]);
  const menu = document.createElement("div");
  menu.className = "ribbon-menu context-menu"; menu.popover = "manual"; menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", "Document");
  signal.addEventListener("abort", () => menu.remove(), { once: true });
  function close(restoreFocus: boolean): void {
    if (signal.aborted) return;
    closed.abort();
    if (restoreFocus) focus();
  }
  for (const [index, group] of groups.entries()) {
    if (index) menu.append(document.createElement("hr"));
    for (const item of group) {
      const button = document.createElement("button"), label = document.createElement("span"), icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      button.type = "button"; button.setAttribute("role", "menuitem"); button.disabled = !!item.disabled; label.textContent = item.label;
      for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) icon.setAttribute(key, value);
      icon.innerHTML = editorIcons[item.icon ?? ""] ?? "";
      button.append(icon, label);
      button.addEventListener("click", () => { close(true); run(item); });
      menu.append(button);
    }
  }
  menu.addEventListener("mousedown", event => event.preventDefault());
  menu.addEventListener("contextmenu", event => event.preventDefault());
  menu.addEventListener("keydown", event => {
    event.stopPropagation();
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")], index = items.indexOf(root.activeElement as HTMLButtonElement);
    const next = ({ ArrowDown: index + 1, ArrowUp: index < 0 ? -1 : index - 1, Home: 0, End: -1 } as Record<string, number>)[event.key];
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); close(true); }
    else if (next !== undefined) { event.preventDefault(); items.at(next % items.length)?.focus(); }
  });
  menu.addEventListener("focusout", event => { if (!menu.contains(event.relatedTarget as Node | null)) close(false); }, { signal });
  for (const type of ["pointerdown", "wheel"] as const) document.addEventListener(type, event => { if (!event.composedPath().includes(menu)) close(type === "wheel"); }, { capture: true, passive: true, signal });
  window.addEventListener("resize", () => close(true), { signal });
  menu.tabIndex = -1;
  root.append(menu); menu.showPopover();
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - bounds.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - bounds.height - 8))}px`;
  (menu.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? menu).focus({ preventScroll: true });
}
