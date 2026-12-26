import type { DocumentCell, DocumentEdit, DocumentElement, DocumentTable } from "@onodocs/sdk";

export type CellArea = NonNullable<DocumentCell["mergedRange"]>;
type TableInsertion = Extract<DocumentEdit, { kind: "table"; action: "insertRow" | "insertColumn" }>;

export function cellInTable(element: DocumentElement | undefined, tableId: string): DocumentCell | undefined {
  let cell: DocumentCell | undefined;
  for (let current = element; current; current = current.parent) {
    if (current.id === tableId) return cell;
    if (current.kind === "cell") cell = current;
  }
  return undefined;
}

function areaInRow(cell: DocumentCell, rowIndex: number): CellArea {
  return cell.mergedRange ?? { rowIndex, columnIndex: cell.columnIndex, rowCount: 1, columnCount: cell.columnSpan };
}

export function cellArea(table: DocumentTable, cell: DocumentCell): CellArea {
  return areaInRow(cell, table.rows.findIndex(row => row.cells.some(({ id }) => id === cell.id)));
}

function union(a: CellArea, b: CellArea): CellArea {
  const rowIndex = Math.min(a.rowIndex, b.rowIndex), columnIndex = Math.min(a.columnIndex, b.columnIndex);
  return { rowIndex, columnIndex, rowCount: Math.max(a.rowIndex + a.rowCount, b.rowIndex + b.rowCount) - rowIndex, columnCount: Math.max(a.columnIndex + a.columnCount, b.columnIndex + b.columnCount) - columnIndex };
}

export function sameArea(a: CellArea, b: CellArea): boolean {
  return a.rowIndex === b.rowIndex && a.columnIndex === b.columnIndex && a.rowCount === b.rowCount && a.columnCount === b.columnCount;
}

export function coveringArea(table: DocumentTable, from: CellArea, to: CellArea): CellArea {
  let area = union(from, to);
  for (;;) {
    const right = area.columnIndex + area.columnCount;
    const next = table.rows.slice(area.rowIndex, area.rowIndex + area.rowCount).flatMap((row, index) => row.cells
      .filter(cell => cell.columnIndex < right && cell.columnIndex + cell.columnSpan > area.columnIndex)
      .map(cell => areaInRow(cell, area.rowIndex + index))).reduce(union, area);
    if (sameArea(area, next)) return area;
    area = next;
  }
}

export function extendArea(table: DocumentTable, anchor: CellArea, area: CellArea, key: string): CellArea | undefined {
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  const step = key === "ArrowDown" || key === (table.properties.authored.rightToLeft ? "ArrowLeft" : "ArrowRight") ? 1 : -1;
  const [index, count] = vertical ? ["rowIndex", "rowCount"] as const : ["columnIndex", "columnCount"] as const;
  const limit = vertical ? table.rows.length : Math.max(...table.rows.flatMap(row => row.cells.map(cell => cell.columnIndex + cell.columnSpan)));
  const end = area[index] + area[count] - 1, fromEnd = area[index] === anchor[index] && (step > 0 || area[count] > anchor[count]);
  for (let edge = (fromEnd ? end : area[index]) + step; edge >= 0 && edge < limit; edge += step) {
    const next = coveringArea(table, anchor, { ...area, [index]: edge, [count]: 1 });
    if (!sameArea(next, area)) return next;
  }
  return undefined;
}

export function insertedCell(table: DocumentTable, { action, index, count = 1 }: TableInsertion): DocumentCell | undefined {
  if (action === "insertRow") {
    const rowIndex = index ?? table.rows.length - count;
    return table.rows[rowIndex]?.cells.find(cell => areaInRow(cell, rowIndex).rowIndex === rowIndex);
  }
  const columnIndex = index ?? Math.max(...table.rows.flatMap(row => row.cells.map(cell => cell.columnIndex + cell.columnSpan))) - count;
  return table.rows.flatMap(row => row.cells).find(cell => cell.columnIndex === columnIndex);
}
