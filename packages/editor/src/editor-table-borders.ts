import type { DocumentTable, TableBorder } from "@onodocs/sdk";

type Cell = DocumentTable["rows"][number]["cells"][number];
type TableBorders = NonNullable<DocumentTable["properties"]["authored"]["borders"]>;
type Side = "top" | "bottom" | "start" | "end";
const opposite = { top: "bottom", bottom: "top", start: "end", end: "start" } as const;
const sides = Object.keys(opposite) as Side[];

function placedCells(table: DocumentTable, rows: DocumentTable["rows"]) {
  return rows.flatMap(row => {
    const rowIndex = table.rows.indexOf(row);
    return row.cells.map((cell, index) => ({ cell, first: index === 0, last: index === row.cells.length - 1, range: cell.mergedRange ?? { rowIndex, columnIndex: cell.columnIndex, rowCount: 1, columnCount: cell.columnSpan } }));
  });
}
type PlacedCell = ReturnType<typeof placedCells>[number];

function tableSide(table: DocumentTable, { first, last, range }: PlacedCell, side: Side): keyof TableBorders {
  const outer = { top: range.rowIndex === 0, bottom: range.rowIndex + range.rowCount === table.rows.length, start: first, end: last }[side];
  return outer ? side : side === "top" || side === "bottom" ? "insideH" : "insideV";
}

function visibleBorder(table: DocumentTable, placed: PlacedCell, side: Side): TableBorder | undefined {
  const border = placed.cell.properties.effective.borders?.[side] ?? table.properties.effective.borders?.[tableSide(table, placed, side)];
  return border && border.style !== "nil" && border.style !== "none" ? border : undefined;
}

function touches(a: PlacedCell["range"], b: PlacedCell["range"], side: Side): boolean {
  if (side === "bottom" || side === "end") return touches(b, a, opposite[side]);
  return side === "top"
    ? b.rowIndex + b.rowCount === a.rowIndex && b.columnIndex < a.columnIndex + a.columnCount && a.columnIndex < b.columnIndex + b.columnCount
    : b.columnIndex + b.columnCount === a.columnIndex && b.rowIndex < a.rowIndex + a.rowCount && a.rowIndex < b.rowIndex + b.rowCount;
}

export function selectedTableBorders(table: DocumentTable, rows: DocumentTable["rows"], cells: readonly Cell[]): TableBorder[] {
  const ids = new Set(cells.map(cell => cell.id));
  return placedCells(table, rows).filter(({ cell }) => ids.has(cell.id)).flatMap(placed => sides.flatMap(side => visibleBorder(table, placed, side) ?? []));
}

export function restyleTableBorders(table: DocumentTable, cells: readonly Cell[], change: Partial<TableBorder>) {
  const ids = new Set(cells.map(cell => cell.id)), all = placedCells(table, table.rows);
  const selected = all.filter(({ cell }) => ids.has(cell.id));
  return all.flatMap(placed => {
    const borders = Object.fromEntries(sides.flatMap(side => {
      if (!ids.has(placed.cell.id) && !selected.some(({ range }) => touches(placed.range, range, side))) return [];
      const border = visibleBorder(table, placed, side);
      return border ? [[side, { ...border, ...change }]] : [];
    }));
    return Object.keys(borders).length ? [{ kind: "properties" as const, targetId: placed.cell.id, cell: { borders } }] : [];
  });
}

export function setTableBorders(table: DocumentTable, borders: TableBorders | null) {
  const cells = placedCells(table, table.rows).flatMap(placed => {
    const authored = placed.cell.properties.authored.borders;
    if (!authored) return [];
    const cleared = borders && Object.fromEntries(sides.filter(side => authored[side] && borders[tableSide(table, placed, side)]).map(side => [side, null]));
    return cleared && !Object.keys(cleared).length ? [] : [{ kind: "properties" as const, targetId: placed.cell.id, cell: { borders: cleared } }];
  });
  return [{ kind: "properties" as const, targetId: table.id, table: { borders } }, ...cells];
}

export function setCellBorders(table: DocumentTable, cells: readonly Cell[], borders: TableBorders | null) {
  if (!borders) return cells.map(cell => ({ kind: "properties" as const, targetId: cell.id, cell: { borders } }));
  const ids = new Set(cells.map(cell => cell.id)), all = placedCells(table, table.rows), selected = all.filter(({ cell }) => ids.has(cell.id));
  return all.flatMap(({ cell, range }) => {
    const inside = ids.has(cell.id);
    const changed = Object.fromEntries(sides.flatMap(side => {
      const shared = selected.some(other => touches(range, other.range, side));
      if (!inside && !shared) return [];
      const border = borders[!inside ? opposite[side] : !shared ? side : side === "top" || side === "bottom" ? "insideH" : "insideV"];
      return border ? [[side, border]] : [];
    }));
    return Object.keys(changed).length ? [{ kind: "properties" as const, targetId: cell.id, cell: { borders: changed } }] : [];
  });
}
