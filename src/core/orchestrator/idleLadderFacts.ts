import type { Card } from "@shared/cards";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import type { TaskWait } from "./idleDependencySteers";

export function uniqueTasks(waits: readonly TaskWait[]): TaskRecord[] {
  return [...new Map(waits.map(({ task }) => [task.id, task])).values()];
}

export function newestCard(cards: Card[]): Card | undefined {
  return cards.reduce<Card | undefined>(
    (newest, card) => (!newest || card.createdAt >= newest.createdAt ? card : newest),
    undefined,
  );
}

export function sameGate(a: TaskGate | null, b: TaskGate | null): boolean {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.ref === b.ref && a.until === b.until && a.reason === b.reason;
}
