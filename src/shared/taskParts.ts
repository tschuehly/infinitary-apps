import type { Card } from "./cards";
import { nowGroupOf } from "./nowPanel";
import type { TaskView } from "./tasks";

/**
 * A parent's Parts tab, derived from the parent link alone (docs/task-card-tabs.md,
 * "The Parts tab"): nothing is stored. A parent's detail read already carries
 * its parts as Tasks rows, the shell already holds every open card, and a
 * part's own detail read carries its past cards and its parts.
 */

/** How many open parts get a tab of their own; the rest sit under one More row. */
export const PARTS_TABS_SHOWN = 8;

/** The card facts the Parts tab reads: what the stack's own order reads. */
export type PartCardFacts = Pick<
  Card,
  "id" | "title" | "taskId" | "priority" | "createdAt" | "author" | "actions"
>;

export const isClosedPart = (part: Pick<TaskView, "status">): boolean =>
  part.status === "done" || part.status === "dropped";

/** The parts as the list draws them: the open ones in tab order, the rest under More, then the closed. */
export type PartsLayout = {
  /** The open parts that get a tab, waiting-on-you ones first. */
  tabs: TaskView[];
  /** The open parts past `PARTS_TABS_SHOWN`, in the same order. */
  more: TaskView[];
  closed: TaskView[];
};

/**
 * Waiting-on-you parts lead - a part whose Tasks group is Waiting on you, or
 * one holding an open card - each group in the order the parts were filed.
 */
export function partsLayoutOf(
  parts: readonly TaskView[],
  withCards: ReadonlySet<string>,
): PartsLayout {
  const open = parts.filter((part) => !isClosedPart(part));
  const waits = (part: TaskView) => withCards.has(part.id) || nowGroupOf(part) === "waiting";
  const ordered = [...open.filter(waits), ...open.filter((part) => !waits(part))];
  return {
    tabs: ordered.slice(0, PARTS_TABS_SHOWN),
    more: ordered.slice(PARTS_TABS_SHOWN),
    closed: parts.filter(isClosedPart),
  };
}

/** One open card of a part, and where it sits. */
export type PartNeed = {
  card: PartCardFacts;
  /** The part the card belongs to: its task. */
  owner: TaskView;
  /** The direct part whose tab shows the card: the owner, or the part the owner is a part of. */
  tab: TaskView;
};

/** A first mate decision names no task: it belongs to the one whose waiting decision it is (`cardTaskOf`). */
const awaitedBy = (card: PartCardFacts, owners: readonly { owner: TaskView; tab: TaskView }[]) =>
  card.author === "firstmate" && card.actions.length > 0
    ? owners.find(({ owner }) => owner.waitingCardId === card.id)
    : undefined;

/**
 * Every open card of any part, in the order it was handed: the core sends
 * the stack's rank (priority band, task urgency, age), which the window keeps
 * (`docs/card-threads.md`). A card of a part's own part is shown on that
 * part's tab.
 */
export function needsYouOf(
  parts: readonly TaskView[],
  subparts: ReadonlyMap<string, readonly TaskView[]>,
  cards: readonly PartCardFacts[],
): PartNeed[] {
  const owners = new Map<string, { owner: TaskView; tab: TaskView }>();
  for (const part of parts) {
    owners.set(part.id, { owner: part, tab: part });
    for (const sub of subparts.get(part.id) ?? []) owners.set(sub.id, { owner: sub, tab: part });
  }
  return cards.flatMap((card) => {
    const found = card.taskId ? owners.get(card.taskId) : awaitedBy(card, [...owners.values()]);
    return found ? [{ card, ...found }] : [];
  });
}

/**
 * The need after `after`, wrapping past the last to the first; the first with
 * none stepped from yet, or one that has since left the list.
 */
export function nextNeed(needs: readonly PartNeed[], after: string | null): PartNeed | undefined {
  if (needs.length === 0) return undefined;
  const at = after === null ? -1 : needs.findIndex((need) => need.card.id === after);
  return needs[(at + 1) % needs.length];
}

/** The open parts that run now, for Overview's Working. */
export const workingPartsOf = (tabs: readonly TaskView[], more: readonly TaskView[]): TaskView[] =>
  [...tabs, ...more].filter((part) => nowGroupOf(part) === "working");

/** What a closed part reported, or null: a list that names the part draws no line without it. */
export const reportedOf = (part: Pick<TaskView, "outcomeSummary">): string | null =>
  part.outcomeSummary?.trim() || null;

/** One closed part's line under Where it stands, which names it by key alone. */
export const standsLineOf = (part: Pick<TaskView, "outcomeSummary" | "title">): string =>
  reportedOf(part) ?? part.title;
