import type { Card, CardThread } from "@shared/cards";
import type { InvokeResponse } from "@shared/ipc";
import { useCallback, useEffect, useState } from "react";
import { useShellStore } from "../app/store";

type Proposal = NonNullable<
  Extract<InvokeResponse<"inf:panel-thread:proposal">, { proposal: unknown }>["proposal"]
>;
export type PanelThreadSession = {
  proposal: Proposal | null;
  proposalRefusal?: string;
  taskTitle?: string;
  proposalCardTitle?: string;
  bindingId?: string;
  card?: Card;
  thread?: CardThread;
  refusal?: string;
};

/** A mounted native view hears its binding and thread through reads and change pushes. */
export function usePanelThreadSession(panel: string, view: string, mount: string | null) {
  const [snapshot, setSnapshot] = useState<{ mount: string; value: PanelThreadSession } | null>(
    null,
  );
  const session = snapshot?.mount === mount ? snapshot.value : null;
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change push advances the revision and requests a fresh scoped read
  useEffect(() => {
    const api = window.infinitary.panelThread;
    if (!api || !mount) {
      setSnapshot(null);
      return;
    }
    let live = true;
    const target = { panel, view, mount };
    void (async () => {
      try {
        const [proposed, active, cards] = await Promise.all([
          api.proposal(target),
          api.read(target),
          window.infinitary.cards.list(),
        ]);
        const proposal = "proposal" in proposed ? proposed.proposal : null;
        const proposalCard = proposal ? cards.find((card) => card.id === proposal.card) : undefined;
        const task = proposal ? await window.infinitary.tasks.detail(proposal.task) : undefined;
        if (!live) return;
        if ("thread" in active) {
          const card = cards.find((item) => item.id === active.thread.cardId);
          const shell = useShellStore.getState();
          const current = shell.threads[active.thread.cardId];
          const last = current?.at(-1)?.id ?? 0;
          const readLast = active.thread.messages.at(-1)?.id ?? 0;
          if (!current || readLast >= last)
            shell.applyThread(active.thread.cardId, active.thread.messages);
          setSnapshot({
            mount,
            value: {
              proposal,
              proposalRefusal: proposed.refusal,
              taskTitle: task?.title,
              proposalCardTitle: proposalCard?.title,
              bindingId: active.bindingId,
              card,
              thread: active.thread,
            },
          });
        } else {
          setSnapshot({
            mount,
            value: {
              proposal,
              proposalRefusal: proposed.refusal,
              taskTitle: task?.title,
              proposalCardTitle: proposalCard?.title,
              refusal: active.refusal,
            },
          });
        }
      } catch {
        if (live) setSnapshot({ mount, value: { proposal: null, refusal: "unavailable" } });
      }
    })();
    const stop = api.onChanged((changed) => {
      if (changed.panel === panel && changed.view === view) refresh();
    });
    return () => {
      live = false;
      stop();
    };
  }, [panel, view, mount, revision, refresh]);
  return { session, refresh };
}
