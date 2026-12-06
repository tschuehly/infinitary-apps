import { describe, expect, it } from "vitest";
import {
  hasUnrelatedPanelDraft,
  panelRowDraft,
  selectPanelRow,
  withPanelRowDraft,
} from "./panelThreadDraft";

describe("approved row question draft preservation", () => {
  const source = { panel: "reading-list", view: "reader" };
  const first = {
    id: "book-17",
    label: "The Left Hand of Darkness",
    snapshot: "Paperback; page 42",
  };
  const second = { id: "book-22", label: "The Dispossessed", snapshot: "Hardcover; page 18" };

  it("keeps the original question's row when another row is selected or send is pending", () => {
    expect(selectPanelRow(first, second, "Which edition?", false)).toEqual({
      selected: first,
      requested: second,
      blocked: true,
    });
    expect(selectPanelRow(first, second, "", true)).toEqual({
      selected: first,
      requested: second,
      blocked: true,
    });
    expect(
      selectPanelRow(first, { ...first, snapshot: "Paperback; page 43" }, "Which edition?", false),
    ).toEqual({ selected: first, blocked: false });
  });

  it("does not relabel an unrelated card draft as a row question", () => {
    expect(hasUnrelatedPanelDraft([], "An existing question", source)).toBe(true);
    expect(
      hasUnrelatedPanelDraft(withPanelRowDraft([], first, source), "Which edition?", source),
    ).toBe(false);
    expect(hasUnrelatedPanelDraft([], "", source)).toBe(false);
    expect(
      hasUnrelatedPanelDraft(withPanelRowDraft([], first, source), "Which edition?", {
        panel: "another-list",
        view: "reader",
      }),
    ).toBe(true);
  });

  it("keeps row context in the existing native note draft without removing other notes", () => {
    const other = {
      start: 0,
      key: "title",
      kind: "text",
      excerpt: "Reading list",
      comment: "Check title",
      line: 1,
    };
    const draft = withPanelRowDraft([other], first, source);
    expect(panelRowDraft(draft)).toEqual(first);
    expect(draft[0]).toEqual(other);
    const switched = withPanelRowDraft(draft, second, source);
    expect(panelRowDraft(switched)).toEqual(second);
    expect(switched).toHaveLength(2);
    expect(switched[0]).toEqual(other);
    const pending = draft.map((note) =>
      note.row
        ? { ...note, panelDelivery: { requestId: "question-1", bindingId: "binding-1" } }
        : note,
    );
    expect(withPanelRowDraft(pending, first, source)).toEqual(pending);
  });

  it("switches after acceptance or an intentional clear, without carrying row A", () => {
    expect(selectPanelRow(first, second, "", false)).toEqual({ selected: second, blocked: false });
    expect(selectPanelRow(undefined, second, "", false)).toEqual({
      selected: second,
      blocked: false,
    });
  });
});
