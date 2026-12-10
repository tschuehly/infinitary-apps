import { describe, expect, it } from "vitest";
import {
  needsYouOf,
  nextNeed,
  PARTS_TABS_SHOWN,
  type PartCardFacts,
  partsLayoutOf,
  reportedOf,
  standsLineOf,
  workingPartsOf,
} from "./taskParts";
import type { TaskView } from "./tasks";

function part(key: string, overrides: Partial<TaskView> = {}): TaskView {
  return {
    id: `id-${key}`,
    key,
    projectId: "scratch",
    parentId: "id-TSC-85",
    kind: "work",
    title: `Part ${key}`,
    goal: null,
    priority: 2,
    status: "active",
    activity: "running",
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 0,
    updatedAt: 0,
    startedAt: 1,
    closedAt: null,
    ...overrides,
  };
}

const waiting = (key: string) => part(key, { waitingCardId: `card-${key}` });
const closed = (key: string, outcome: string | null) =>
  part(key, { status: "done", closedReason: "merged", outcomeSummary: outcome, activity: null });

function card(id: string, task: string, priority = 0, createdAt = 0): PartCardFacts {
  return {
    id,
    title: `Card ${id}`,
    taskId: task,
    priority,
    createdAt,
    author: "crewmate",
    actions: [],
  };
}

describe("a parent's parts as the Parts tab lists them", () => {
  // TSC-85 as the captain saw it: 13 parts, 11 closed, two waiting on him.
  it("puts the waiting parts first, then the rest in filing order, and the closed apart", () => {
    const parts = [
      part("TSC-90"),
      closed("TSC-86", "Landed the player"),
      waiting("TSC-88"),
      part("TSC-91"),
      waiting("TSC-89"),
    ];
    const layout = partsLayoutOf(parts, new Set());
    expect(layout.tabs.map((p) => p.key)).toEqual(["TSC-88", "TSC-89", "TSC-90", "TSC-91"]);
    expect(layout.more).toEqual([]);
    expect(layout.closed.map((p) => p.key)).toEqual(["TSC-86"]);
  });

  it("counts a part holding an open card as waiting even before its row says so", () => {
    const parts = [part("A-1"), part("A-2")];
    const layout = partsLayoutOf(parts, new Set(["id-A-2"]));
    expect(layout.tabs.map((p) => p.key)).toEqual(["A-2", "A-1"]);
  });

  it("gives eight open parts a tab each and puts the ninth and tenth under More", () => {
    const parts = Array.from({ length: 10 }, (_, i) => part(`P-${i + 1}`));
    const layout = partsLayoutOf(parts, new Set(["id-P-10"]));
    expect(PARTS_TABS_SHOWN).toBe(8);
    expect(layout.tabs.map((p) => p.key)).toEqual([
      "P-10",
      "P-1",
      "P-2",
      "P-3",
      "P-4",
      "P-5",
      "P-6",
      "P-7",
    ]);
    expect(layout.more.map((p) => p.key)).toEqual(["P-8", "P-9"]);
  });

  it("shows exactly eight open parts with no More row, and a dropped part as closed", () => {
    const parts = [
      ...Array.from({ length: 8 }, (_, i) => part(`P-${i + 1}`)),
      part("P-9", { status: "dropped", closedReason: "cancelled" }),
    ];
    const layout = partsLayoutOf(parts, new Set());
    expect(layout.tabs).toHaveLength(8);
    expect(layout.more).toEqual([]);
    expect(layout.closed.map((p) => p.key)).toEqual(["P-9"]);
  });
});

describe("what needs the captain on a parent", () => {
  const parts = [part("A-1"), part("A-2", { children: { total: 1, closed: 0 } }), part("A-3")];
  const sub = part("A-2a", { parentId: "id-A-2" });
  const subparts = new Map([["id-A-2", [sub]]]);

  // The core ranks by priority band, then task urgency, then age: the newer c-sub outranks the older c-1.
  it("lists the open card of every part, and of a part's own part, in the order the core sent", () => {
    const cards = [
      card("c-3", "id-A-3", 1, 40),
      card("c-stranger", "id-elsewhere", 5, 1),
      card("c-sub", "id-A-2a", 0, 30),
      card("c-1", "id-A-1", 0, 10),
    ];
    const needs = needsYouOf(parts, subparts, cards);
    expect(needs.map((need) => need.card.id)).toEqual(["c-3", "c-sub", "c-1"]);
    // A part's own part shows on the part's tab, and names its own key.
    const nested = needs.find((need) => need.card.id === "c-sub");
    expect(nested?.tab.key).toBe("A-2");
    expect(nested?.owner.key).toBe("A-2a");
  });

  // A first mate decision names no task; the task waiting on it is its owner (docs/task-record.md).
  it("counts a first mate decision for the part that waits on it, a part's own part too", () => {
    const decision = (id: string): PartCardFacts => ({
      id,
      title: `Card ${id}`,
      priority: 0,
      createdAt: 0,
      author: "firstmate",
      actions: [{ id: "yes", label: "Yes" }],
    });
    const waitingSub = new Map([["id-A-2", [{ ...sub, waitingCardId: "d-sub" }]]]);
    const needs = needsYouOf([waiting("A-1"), parts[1] as TaskView], waitingSub, [
      decision("card-A-1"),
      decision("d-sub"),
      decision("about-no-task"),
    ]);
    expect(needs.map((need) => [need.card.id, need.owner.key, need.tab.key])).toEqual([
      ["card-A-1", "A-1", "A-1"],
      ["d-sub", "A-2a", "A-2"],
    ]);
  });

  it("keeps the card of a closed part's own part in reach, with the part still listed closed", () => {
    const done = closed("A-2", "Picked the venue");
    const needs = needsYouOf([done], subparts, [card("c-sub", "id-A-2a")]);
    expect(needs.map((need) => need.tab.key)).toEqual(["A-2"]);
    expect(partsLayoutOf([done], new Set([done.id])).closed.map((p) => p.key)).toEqual(["A-2"]);
  });

  it("steps to the next card, wrapping past the last, and starts over for one that left", () => {
    const needs = needsYouOf(parts, subparts, [card("c-1", "id-A-1"), card("c-3", "id-A-3", 0, 5)]);
    expect(nextNeed(needs, null)?.card.id).toBe("c-1");
    expect(nextNeed(needs, "c-1")?.card.id).toBe("c-3");
    expect(nextNeed(needs, "c-3")?.card.id).toBe("c-1");
    expect(nextNeed(needs, "answered-meanwhile")?.card.id).toBe("c-1");
    expect(nextNeed([], null)).toBeUndefined();
  });
});

describe("Overview's Working and Where it stands", () => {
  it("lists the parts that run now, not the ones that wait on the captain", () => {
    const layout = partsLayoutOf([part("A-1"), waiting("A-2")], new Set());
    expect(workingPartsOf(layout.tabs, layout.more).map((p) => p.key)).toEqual(["A-1"]);
  });

  it("reads a closed part from what it reported, else from its title", () => {
    expect(standsLineOf(closed("A-1", "  Merged the sleep player.  "))).toBe(
      "Merged the sleep player.",
    );
    expect(standsLineOf(closed("A-2", null))).toBe("Part A-2");
    expect(standsLineOf(closed("A-3", "   "))).toBe("Part A-3");
  });

  // The Closed list shows each title, so a title repeated under itself says nothing.
  it("has no line of its own for a closed part that reported nothing", () => {
    expect(reportedOf(closed("A-1", "  Merged the sleep player.  "))).toBe(
      "Merged the sleep player.",
    );
    expect(reportedOf(closed("A-2", null))).toBeNull();
    expect(reportedOf(closed("A-3", "   "))).toBeNull();
  });
});
