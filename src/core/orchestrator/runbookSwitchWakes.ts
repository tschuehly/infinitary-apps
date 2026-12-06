import type { LiveRunbookTransition } from "../runbooks/runbooks";
import type { KindWords } from "./wakes";

export const RUNBOOK_SWITCH_ONCE = "runbook-switch:";
export const runbookSwitchRef = (id: string): string => `runbook-switch:${id}`;

/** A setting transition is operational guidance, not a captain's consent. */
export type RunbookSwitchFacts = {
  kind: "runbook-switch";
  transition: LiveRunbookTransition;
  audience: "firstmate" | "crew";
  current?: boolean;
  latest?: string;
};

export const RUNBOOK_SWITCH_WORDS: KindWords<RunbookSwitchFacts> = {
  "runbook-switch": ({ transition, audience, current, latest }) => {
    if (audience === "crew")
      // i18n-exempt: this wake is served only to a model.
      return "A runbook switch changed. Use the current runbook states in this input; they supersede older runbook state guidance.";
    if (current === undefined || latest === undefined)
      // i18n-exempt: this wake is served only to a model.
      return "A runbook switch changed, but its current state is unavailable. Do not infer it is off.";
    const stale = current !== transition.after || latest !== transition.id;
    // i18n-exempt: this wake is served only to a model.
    return `[fm-op] Runbook ${transition.name} changed from ${transition.before ? "on" : "off"} to ${transition.after ? "on" : "off"} (transition ${transition.id}). Its current state is ${current ? "on" : "off"}; its latest transition is ${latest}.${stale ? " This transition is stale; do not perform its procedure or start another preflight. Follow the latest transition instead." : ""}\n\n${transition.guide}`;
  },
};
