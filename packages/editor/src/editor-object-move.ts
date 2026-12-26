import type { DocumentImage, DocumentSelection, GeometryFragment } from "@onodocs/sdk";
import type { DocumentView } from "@onodocs/canvas";

type Point = Readonly<{ x: number; y: number }>;
export interface ObjectDrop { readonly pageIndex: number; readonly x: number; readonly y: number; readonly caret?: DocumentSelection["start"] }

export function startObjectDrag(view: DocumentView, fragment: GeometryFragment, start: Point, caretAt: (point: Point) => DocumentSelection["start"] | undefined) {
  const { pageIndex, bounds } = fragment, corner = view.toClient(pageIndex, bounds), end = view.toClient(pageIndex, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
  const preview = document.createElement("div");
  preview.className = "object-drag-preview"; preview.setAttribute("aria-hidden", "true");
  Object.assign(preview.style, { width: `${end.x - corner.x}px`, height: `${end.y - corner.y}px` });
  let point = start, moved = false;
  return {
    preview,
    move(next: Point): boolean {
      moved ||= Math.hypot(next.x - start.x, next.y - start.y) >= 4;
      point = next;
      Object.assign(preview.style, { left: `${corner.x + next.x - start.x}px`, top: `${corner.y + next.y - start.y}px` });
      return moved;
    },
    drop(): ObjectDrop | undefined {
      const page = moved ? view.fromClient(point) : undefined;
      if (!page) return undefined;
      const origin = view.toClient(page.pageIndex, { x: 0, y: 0 }), unit = view.toClient(page.pageIndex, { x: 1, y: 1 });
      const caret = caretAt(point);
      return { pageIndex: page.pageIndex, x: (corner.x + point.x - start.x - origin.x) / (unit.x - origin.x), y: (corner.y + point.y - start.y - origin.y) / (unit.y - origin.y), ...(caret && { caret }) };
    },
  };
}

export function movedLayout({ horizontal, vertical }: DocumentImage["layout"], { pageIndex, rectangle, bounds }: GeometryFragment, drop: ObjectDrop) {
  const position = (current: typeof horizontal, axis: "x" | "y") => {
    const distance = Math.round(drop[axis] - bounds[axis]) / 20;
    return current?.offset !== undefined && drop.pageIndex === pageIndex
      ? { relativeTo: current.relativeTo, offset: current.offset + distance }
      : { relativeTo: "page" as const, offset: rectangle[axis] / 20 + distance };
  };
  return { horizontal: position(horizontal, "x"), vertical: position(vertical, "y") };
}
