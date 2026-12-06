import { describe, expect, it, vi } from "vitest";
import { registerPanelRowReveal, revealPanelRow } from "./panelRowReveal";

describe("panel row reveal (approved native panel chat)", () => {
  it("reveals only the row's originating panel and view", async () => {
    const reveal = vi.fn(async () => true);
    const stop = registerPanelRowReveal("reading-thread", "reading-list", "books", reveal);
    expect(await revealPanelRow("reading-thread", "reading-list", "books", "book-17")).toBe(true);
    expect(reveal).toHaveBeenCalledWith("book-17");
    expect(await revealPanelRow("reading-thread", "reading-list", "articles", "book-17")).toBe(
      false,
    );
    expect(await revealPanelRow("reading-thread", "other-panel", "books", "book-17")).toBe(false);
    stop();
    expect(await revealPanelRow("reading-thread", "reading-list", "books", "book-17")).toBe(false);
  });

  it("reports unavailable instead of choosing between two matching mounted views", async () => {
    const first = vi.fn(async () => true);
    const second = vi.fn(async () => true);
    const stopFirst = registerPanelRowReveal("reading-thread", "reading-list", "books", first);
    const stopSecond = registerPanelRowReveal("reading-thread", "reading-list", "books", second);
    expect(await revealPanelRow("reading-thread", "reading-list", "books", "book-17")).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    stopFirst();
    stopSecond();
  });
});
