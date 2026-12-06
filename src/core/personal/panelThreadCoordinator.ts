import type {
  PanelThreadBinding,
  PanelThreadBindings,
  PanelThreadTarget,
} from "../storage/panelThreadBindings";
import type { PanelThreadAuthority, PanelThreadRefusal } from "./panelThreadAuthority";

type BindingResult =
  | { ok: true; binding: PanelThreadBinding }
  | { ok: false; reason: PanelThreadRefusal | "proposal-changed" };

/** A proposal carries no grant until the person confirms its exact current target. */
export class PanelThreadCoordinator {
  constructor(
    private readonly bindings: PanelThreadBindings,
    private readonly authority: PanelThreadAuthority,
    private readonly changed: (panel: string, view: string) => void = () => {},
  ) {}

  prepare(target: PanelThreadTarget): BindingResult {
    const checked = this.authority.checkTarget(target);
    if (!checked.ok) return checked;
    const binding = this.bindings.prepare(target);
    this.changed(target.panel, target.view);
    return { ok: true, binding };
  }

  confirm(panel: string, view: string, proposalId: string): BindingResult {
    const proposal = this.bindings.proposal(panel, view);
    if (!proposal || proposal.id !== proposalId) return { ok: false, reason: "proposal-changed" };
    const checked = this.authority.checkTarget(proposal);
    if (!checked.ok) return checked;
    const binding = this.bindings.confirm(panel, view, proposalId);
    if (!binding) return { ok: false, reason: "proposal-changed" };
    this.changed(panel, view);
    return { ok: true, binding };
  }

  cancel(panel: string, view: string, proposalId: string): boolean {
    const changed = this.bindings.cancel(panel, view, proposalId);
    if (changed) this.changed(panel, view);
    return changed;
  }

  revoke(panel: string, view: string, bindingId: string): boolean {
    const changed = this.bindings.revoke(panel, view, bindingId);
    if (changed) this.changed(panel, view);
    return changed;
  }
}
