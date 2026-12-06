import * as m from "@shared/i18n/messages.generated";
import { useRef, useState } from "react";
import { Button } from "../design";
import type { PanelThreadSession } from "./usePanelThreadSession";

/** A proposal names the task and its anchor before a native confirmation can connect it. */
export function PanelThreadConfirm({
  panel,
  view,
  mount,
  session,
  refresh,
}: {
  panel: string;
  view: string;
  mount: string;
  session: PanelThreadSession;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [failed, setFailed] = useState(false);
  const proposal = session.proposal;
  if (!proposal) return null;
  const ready = !!session.taskTitle && !!session.proposalCardTitle && !session.proposalRefusal;
  const respond = async (confirm: boolean) => {
    const api = window.infinitary.panelThread;
    if (!api || busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const target = { panel, view, mount, proposalId: proposal.id };
      if (confirm) {
        const result = await api.confirm(target);
        if (!result.ok) setFailed(true);
      } else {
        const result = await api.cancel(target);
        if (!result.changed) setFailed(true);
      }
      refresh();
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <section
      data-panel-thread-confirm=""
      style={{ padding: "var(--space-3)", borderBlockStart: "1px solid var(--line-2)" }}
    >
      {ready && session.taskTitle && session.proposalCardTitle ? (
        <p>{m.panelThreadConfirm({ task: session.taskTitle, card: session.proposalCardTitle })}</p>
      ) : (
        <p>{m.panelThreadUnavailable()}</p>
      )}
      {failed && <p role="alert">{m.panelThreadUnavailable()}</p>}
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <Button variant="primary" disabled={!ready || busy} onClick={() => void respond(true)}>
          {m.panelThreadConnect()}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void respond(false)}>
          {m.integrationsConfirmNotNow()}
        </Button>
      </div>
    </section>
  );
}
