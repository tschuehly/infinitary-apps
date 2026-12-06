import { afterEach, describe, expect, it, vi } from "vitest";
import { type FramePanelPage, framePanelActions } from "./panelActions";

const focus = vi.hoisted(() => ({ held: false }));
vi.mock("./frames/frameFocus", async (original) => ({
  ...(await original<typeof import("./frames/frameFocus")>()),
  frameHoldsFocus: async () => focus.held,
}));

afterEach(() => {
  focus.held = false;
  vi.unstubAllGlobals();
});

describe("approved personal panel row annotation boundary", () => {
  it("opens only bounded row data from a focused, activated card frame", async () => {
    const selected: unknown[] = [];
    const page: FramePanelPage = {
      panel: { id: "reading-list", title: "Reading list", own: false },
      frame: () => null,
      card: "reading-list-card",
      reads: [],
      moves: false,
      decides: false,
      onAnnotate: (row) => selected.push(row),
    };
    const action = framePanelActions(page);
    expect(action.actions).toContain("card.annotate");
    const row = {
      id: "book-17",
      label: "The Left Hand of Darkness",
      snapshot: "Reading · page 42",
    };
    vi.stubGlobal("navigator", { userActivation: { isActive: false } });
    focus.held = true;
    await action.onAction("card.annotate", row);
    expect(selected).toEqual([]);
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    focus.held = false;
    await action.onAction("card.annotate", row);
    expect(selected).toEqual([]);
    focus.held = true;
    await action.onAction("card.annotate", { ...row, task: "another-task" });
    expect(selected).toEqual([]);
    await action.onAction("card.annotate", row);
    expect(selected).toEqual([row]);
    expect(
      framePanelActions({ ...page, draft: { id: "reading-list.draft" } }).actions,
    ).not.toContain("card.annotate");
    expect(framePanelActions({ ...page, card: undefined }).actions).not.toContain("card.annotate");
  });
});
