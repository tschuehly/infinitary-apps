import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design";
import { NO_NOTES } from "./AnnotationControls";

/** An unresolved panel send can be stopped from its native card, even after the panel is gone. */
export function PanelDraftRecovery({ cardId }: { cardId: string }) {
  const marker = useShellStore(
    (state) =>
      (state.replyNotes[cardId] ?? NO_NOTES).find((note) => note.panelDelivery)?.panelDelivery,
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!marker) return null;
  const recover = async () => {
    const api = window.infinitary.panelThread;
    if (!api || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await api.recoverDraft({ cardId, requestId: marker.requestId });
      if (!("released" in result) && !("delivery" in result)) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Button variant="secondary" disabled={busy} onClick={() => void recover()}>
        {m.panelThreadRecover()}
      </Button>
      {failed && <span role="status">{m.panelThreadUnknown()}</span>}
    </div>
  );
}
