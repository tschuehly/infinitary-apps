import { afterEach, describe, expect, it, vi } from "vitest";
import { waitPanelDraft } from "./waitPanelDraft";

afterEach(() => vi.unstubAllGlobals());

describe("approved native panel send", () => {
  it("waits for the exact saved row, words and pending identity without polling", async () => {
    const row = {
      id: "book-17",
      label: "The Left Hand of Darkness",
      snapshot: "Paperback; page 42",
    };
    const pending = { requestId: "question-1", bindingId: "binding-1" };
    const source = { panel: "reading-list", view: "reader" };
    const note = {
      start: 0,
      key: "panel-row:book-17",
      kind: "panel-row",
      excerpt: row.label,
      comment: "",
      line: 1,
      row,
      panelRowSource: source,
      panelDelivery: pending,
    };
    const draft = {
      cardId: "anchor",
      lifecycle: "opening-1",
      revision: 1,
      words: "Which edition?",
      answers: [],
      notes: [note],
    };
    let publish: (value: typeof draft) => void = () => {};
    let listening = false;
    const read = vi.fn(async () => []);
    vi.stubGlobal("window", {
      infinitary: {
        cards: {
          drafts: read,
          onDraft: (listener: typeof publish) => {
            publish = listener;
            listening = true;
            return () => {
              listening = false;
            };
          },
        },
      },
    });
    const result = waitPanelDraft({
      cardId: "anchor",
      lifecycle: "opening-1",
      words: draft.words,
      row,
      source,
      pending,
      signal: new AbortController().signal,
    });
    publish({ ...draft, words: "Another question" });
    expect(listening).toBe(true);
    publish(draft);
    expect(await result).toBe(true);
    expect(listening).toBe(false);
    const otherPanel = waitPanelDraft({
      cardId: "anchor",
      lifecycle: "opening-1",
      words: draft.words,
      row,
      source,
      pending,
      signal: new AbortController().signal,
    });
    publish({
      ...draft,
      notes: [{ ...note, panelRowSource: { panel: "another-list", view: "reader" } }],
    });
    expect(await otherPanel).toBe(false);
    expect(listening).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
