import { type Card, cardAnswerer } from "@shared/cards";
import type { PanelThreadBinding, PanelThreadTarget } from "../storage/panelThreadBindings";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";

export type PanelThreadRefusal =
  | "unbound"
  | "binding-changed"
  | "ungranted"
  | "task-closed"
  | "task-unavailable"
  | "card-unavailable";

export type PanelThreadResolution =
  | { ok: true; binding: PanelThreadBinding; card: Card }
  | { ok: false; reason: PanelThreadRefusal };

/** Resolves authority from home-owned records, never from a panel frame's target IDs. */
export class PanelThreadAuthority {
  constructor(
    private readonly bindings: {
      active(panel: string, view: string): PanelThreadBinding | undefined;
    },
    private readonly panels: { panelThreadGrant(panel: string, view: string): boolean },
    private readonly tasks: { get(id: string): TaskRecord | undefined },
    private readonly cards: { get(id: string): Card | undefined },
  ) {}

  checkTarget(
    target: PanelThreadTarget,
  ): { ok: true; card: Card } | { ok: false; reason: PanelThreadRefusal } {
    if (!this.panels.panelThreadGrant(target.panel, target.view)) {
      return { ok: false, reason: "ungranted" };
    }
    const task = this.tasks.get(target.task);
    if (!task || TaskService.isClosed(task)) return { ok: false, reason: "task-closed" };
    if (task.status !== "active") return { ok: false, reason: "task-unavailable" };
    const card = this.cards.get(target.card);
    if (
      !card ||
      card.taskId !== target.task ||
      card.lifecycleId !== target.lifecycle ||
      card.author !== "crewmate" ||
      cardAnswerer(card) !== "crewmate" ||
      card.status !== "ready" ||
      card.actions.length !== 0
    ) {
      return { ok: false, reason: "card-unavailable" };
    }
    return { ok: true, card };
  }

  resolve(panel: string, view: string, bindingId: string): PanelThreadResolution {
    const binding = this.bindings.active(panel, view);
    if (!binding) return { ok: false, reason: "unbound" };
    if (binding.id !== bindingId) return { ok: false, reason: "binding-changed" };
    const target = this.checkTarget(binding);
    return target.ok ? { ok: true, binding, card: target.card } : target;
  }
}
