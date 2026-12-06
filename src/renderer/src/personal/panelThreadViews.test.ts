import type { PersonalExtensionView } from "@shared/personal/manifest";
import { describe, expect, it } from "vitest";
import { framedCodeOf } from "./framedCode";

describe("approved personal panel thread views", () => {
  it("only passes a personal view's declared thread views to native chrome", () => {
    const personal: PersonalExtensionView = {
      id: "reading-list",
      source: "yours",
      by: null,
      title: "Reading list",
      placement: { x: "right", y: "top" },
      order: 100,
      size: "content",
      present: true,
      ownPresence: false,
      moves: false,
      running: false,
      reads: [],
      sql: [],
      panel: null,
      frame: { version: "0123456789abcdef" },
      server: null,
      cardViews: ["reader"],
      threadViews: ["reader"],
      cards: {},
      header: [],
      commands: [],
      error: null,
    };
    expect(framedCodeOf(personal)?.threadViews).toEqual(["reader"]);
    expect(
      framedCodeOf({ ...personal, source: "installed", by: "Publisher" })?.threadViews,
    ).toBeUndefined();
    const { threadViews: _threadViews, ...olderHome } = personal;
    expect(framedCodeOf(olderHome)?.threadViews).toBeUndefined();
  });
});
