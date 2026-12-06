import { describe, expect, it } from "vitest";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { CardDrafts } from "./cardDrafts";

describe("approved pending panel question", () => {
  it("keeps the saved words and row against an older viewer until the send resolves", () => {
    const db = openInMemoryDatabase();
    const cards = new CardStore(db);
    cards.upsert({
      id: "reader-anchor",
      taskId: "reader-task",
      author: "crewmate",
      priority: 30,
      title: "Reading questions",
      meta: "crewmate",
      body: "Ask about a reading item.",
      actions: [],
      status: "ready",
      createdAt: 1000,
      lifecycleId: "opening-1",
    });
    const drafts = new CardDrafts(db, () => {});
    const row = {
      id: "book-17",
      label: "The Left Hand of Darkness",
      snapshot: "Paperback; page 42",
    };
    const note = {
      start: 0,
      key: "panel-row:book-17",
      kind: "panel-row",
      excerpt: row.label,
      comment: "",
      line: 1,
      row,
      panelDelivery: { requestId: "question-1", bindingId: "binding-1" },
    };
    const saved = drafts.change("reader-anchor", {
      since: 0,
      lifecycle: "opening-1",
      words: "Which edition?",
      notes: [note],
    });
    if (!("draft" in saved)) throw new Error("Expected a saved draft");
    expect(drafts.hasPendingPanelDelivery("reader-anchor")).toBe(true);
    const older = drafts.change("reader-anchor", {
      since: saved.draft.revision,
      lifecycle: "opening-1",
      words: "Different question",
      notes: [],
    });
    expect(older).toMatchObject({
      draft: { words: "Which edition?", notes: [note] },
      passed: { words: true, notes: true },
    });
    const refused = drafts.resolvePanelDelivery(
      "reader-anchor",
      "opening-1",
      "question-1",
      "binding-1",
      false,
    );
    expect(refused).toMatchObject({ draft: { words: "Which edition?", notes: [{ row }] } });
    if (!("draft" in refused)) throw new Error("Expected a resolved draft");
    expect(refused.draft.notes[0]?.panelDelivery).toBeUndefined();
    expect(drafts.hasPendingPanelDelivery("reader-anchor")).toBe(false);
    const changed = drafts.change("reader-anchor", {
      since: refused.draft.revision,
      lifecycle: "opening-1",
      words: "Another question",
    });
    expect(changed).toMatchObject({ draft: { words: "Another question" } });
    db.close();
  });
});
