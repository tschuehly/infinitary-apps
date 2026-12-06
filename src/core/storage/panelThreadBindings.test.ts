import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "./db";
import { PanelThreadBindings } from "./panelThreadBindings";

describe("approved personal panel thread binding", () => {
  it("keeps the existing recipient until the exact proposed replacement is confirmed", () => {
    const db = openInMemoryDatabase();
    const bindings = new PanelThreadBindings(db);
    const first = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "task-a",
      card: "card-a",
      lifecycle: "life-a",
    });
    expect(bindings.active("reading-list", "reader")).toBeUndefined();
    expect(bindings.confirm("reading-list", "reader", first.id)).toEqual(first);
    const stale = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "task-b",
      card: "card-b",
      lifecycle: "life-b",
    });
    const latest = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "task-c",
      card: "card-c",
      lifecycle: "life-c",
    });
    expect(bindings.confirm("reading-list", "reader", stale.id)).toBeUndefined();
    expect(bindings.active("reading-list", "reader")).toEqual(first);
    expect(bindings.confirm("reading-list", "reader", latest.id)).toEqual(latest);
    expect(bindings.proposal("reading-list", "reader")).toBeUndefined();
    expect(bindings.revoke("reading-list", "reader", first.id)).toBe(false);
    expect(bindings.active("reading-list", "reader")).toEqual(latest);
    const pending = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "task-d",
      card: "card-d",
      lifecycle: "life-d",
    });
    expect(bindings.revoke("reading-list", "reader", latest.id)).toBe(true);
    expect(bindings.active("reading-list", "reader")).toBeUndefined();
    expect(bindings.confirm("reading-list", "reader", pending.id)).toBeUndefined();
    const other = bindings.prepare({
      panel: "reading-list",
      view: "notes",
      task: "task-a",
      card: "card-a",
      lifecycle: "life-a",
    });
    const reopened = new PanelThreadBindings(db);
    expect(reopened.confirm("reading-list", "reader", other.id)).toBeUndefined();
    expect(reopened.cancel("reading-list", "notes", first.id)).toBe(false);
    expect(reopened.cancel("reading-list", "notes", other.id)).toBe(true);
    expect(reopened.confirm("reading-list", "notes", other.id)).toBeUndefined();
    db.close();
  });
});
