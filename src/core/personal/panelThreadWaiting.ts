import type { PanelThreadBindings } from "../storage/panelThreadBindings";
import type { PanelThreadAuthority } from "./panelThreadAuthority";

/** A waiting task is held only by its own still-live proposed or confirmed anchor. */
export function panelThreadWaitTarget(
  bindings: PanelThreadBindings,
  authority: PanelThreadAuthority | undefined,
  taskId: string,
  panel: string,
  view: string,
): { card: string; lifecycle: string } | undefined {
  for (const binding of [bindings.active(panel, view), bindings.proposal(panel, view)]) {
    if (binding?.task === taskId && authority?.checkTarget(binding).ok)
      return { card: binding.card, lifecycle: binding.lifecycle };
  }
  return undefined;
}
