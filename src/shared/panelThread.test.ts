import { describe, expect, it } from "vitest";
import { parsePanelThreadRow } from "./panelThread";

describe("approved personal panel row context", () => {
  it("keeps a stable row identity and a plain-text snapshot apart from the question", () => {
    const row = {
      id: "booking-2025-12-05-a",
      label: "Muster GmbH · 15,00 €",
      snapshot: "Date: 05.12.2025\nAmount: -15,00 €\nSuggested treatment: office supplies",
    };
    expect(parsePanelThreadRow(row)).toEqual(row);
    expect(parsePanelThreadRow({ ...row, task: "another-task" })).toBeUndefined();
    expect(parsePanelThreadRow({ ...row, id: "" })).toBeUndefined();
    expect(parsePanelThreadRow({ ...row, snapshot: "€".repeat(1_500) })).toBeUndefined();
  });
});
