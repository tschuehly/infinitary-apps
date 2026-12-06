import type { CardNote } from "@shared/cardNotes";
import type { PanelThreadRow } from "@shared/panelThread";

export function panelRowDraft(notes: readonly CardNote[]): PanelThreadRow | undefined {
  return notes.find((note) => note.kind === "panel-row" && note.row)?.row;
}

export function hasUnrelatedPanelDraft(
  notes: readonly CardNote[],
  words: string,
  source: { panel: string; view: string },
): boolean {
  return (
    (!panelRowDraft(notes) && words.length > 0) ||
    notes.some(
      (note) =>
        note.kind !== "panel-row" ||
        note.panelRowSource?.panel !== source.panel ||
        note.panelRowSource?.view !== source.view,
    )
  );
}

/** A row draft uses the existing native card draft, not a panel-owned comment store. */
export function withPanelRowDraft(
  notes: readonly CardNote[],
  row: PanelThreadRow,
  source: { panel: string; view: string },
): CardNote[] {
  const existing = notes.find((note) => note.kind === "panel-row" && note.row?.id === row.id);
  if (existing?.panelDelivery) return [...notes];
  return [
    ...notes.filter((note) => note.kind !== "panel-row"),
    {
      start: 0,
      key: `panel-row:${row.id}`,
      kind: "panel-row",
      excerpt: row.label,
      comment: "",
      line: 1,
      row,
      panelRowSource: source,
    },
  ];
}

export type PanelRowSelection =
  | { selected: PanelThreadRow; blocked: false }
  | { selected: PanelThreadRow; blocked: true; requested: PanelThreadRow };

/** A pending or unsent question stays attached to the row it was written about. */
export function selectPanelRow(
  current: PanelThreadRow | undefined,
  next: PanelThreadRow,
  words: string,
  pending: boolean,
): PanelRowSelection {
  if (current && current.id !== next.id && (words.length > 0 || pending)) {
    return { selected: current, blocked: true, requested: next };
  }
  if (current && current.id === next.id && (words.length > 0 || pending)) {
    return { selected: current, blocked: false };
  }
  return { selected: next, blocked: false };
}
