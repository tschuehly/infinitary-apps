import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { CardThread, ReplyRow } from "../cards/CardThread";
import { Button } from "../design";
import { panelRowDraft } from "./panelThreadDraft";
import { waitPanelDraft } from "./waitPanelDraft";

type DeliveryState = "queued" | "delivered" | "refused" | "unknown";

/** A panel uses the anchor's native thread and draft; frame code cannot send. */
export function PanelThreadConversation({
  panel,
  view,
  mount,
  bindingId,
  card,
  onPending,
}: {
  panel: string;
  view: string;
  mount: string;
  bindingId: string;
  card: Card;
  onPending: (pending: boolean) => void;
}) {
  const liveCard =
    useShellStore((state) => state.cards.find((item) => item.id === card.id)) ?? card;
  const notes = useShellStore((state) => state.replyNotes[card.id]) ?? [];
  const row =
    notes.length === 1 &&
    notes[0]?.panelRowSource?.panel === panel &&
    notes[0]?.panelRowSource?.view === view
      ? panelRowDraft(notes)
      : undefined;
  const marker = notes.find((note) => note.panelDelivery)?.panelDelivery;
  const [delivery, setDelivery] = useState<DeliveryState | null>(null);
  const [working, setWorking] = useState(false);
  const [messageId, setMessageId] = useState<number | null>(null);
  const messages = useShellStore((state) => state.threads[card.id]);
  const [requestId, setRequestId] = useState<string | null>(null);
  const record = useCallback((value: { state: DeliveryState; messageId: number }) => {
    setDelivery(value.state);
    setMessageId(value.messageId);
  }, []);
  const abort = useRef(new AbortController());
  const inFlight = useRef(false);
  useEffect(() => () => abort.current.abort(), []);
  useEffect(() => {
    const api = window.infinitary.panelThread;
    if (!api || !requestId) return;
    let live = true;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void api.status({ panel, view, mount, bindingId, requestId }).then(
        (result) => {
          if (live && current === generation && "delivery" in result) record(result.delivery);
        },
        () => {
          if (live && current === generation) setDelivery("unknown");
        },
      );
    };
    const stop = api.onChanged((change) => {
      if (change.panel === panel && change.view === view) refresh();
    });
    refresh();
    return () => {
      live = false;
      stop();
    };
  }, [panel, view, mount, bindingId, requestId, record]);
  useEffect(() => {
    const api = window.infinitary.panelThread;
    if (!api || !marker || inFlight.current) return;
    if ((marker.panel && marker.panel !== panel) || (marker.view && marker.view !== view)) return;
    let live = true;
    onPending(true);
    void api
      .status({ panel, view, mount, bindingId: marker.bindingId, requestId: marker.requestId })
      .then(
        (result) => {
          if (!live) return;
          if ("delivery" in result) {
            setRequestId(marker.requestId);
            record(result.delivery);
            onPending(false);
          } else setDelivery("unknown");
        },
        () => {
          if (live) setDelivery("unknown");
        },
      );
    return () => {
      live = false;
    };
  }, [panel, view, mount, marker, onPending, record]);
  const send = async (words: string): Promise<boolean> => {
    const api = window.infinitary.panelThread;
    if (!api || !row || !card.lifecycleId || marker || notes.length !== 1) return false;
    inFlight.current = true;
    setWorking(true);
    onPending(true);
    const requestId = crypto.randomUUID();
    const pending = { requestId, bindingId, panel, view };
    const target = { panel, view, mount, bindingId, requestId };
    let definitive = false;
    try {
      if (
        !(await waitPanelDraft({
          cardId: card.id,
          lifecycle: card.lifecycleId,
          words,
          row,
          source: { panel, view },
          signal: abort.current.signal,
        }))
      )
        return false;
      useShellStore.setState((state) => ({
        replyNotes: {
          ...state.replyNotes,
          [card.id]: (state.replyNotes[card.id] ?? []).map((note) =>
            note.row?.id === row.id &&
            note.panelRowSource?.panel === panel &&
            note.panelRowSource.view === view
              ? { ...note, panelDelivery: pending }
              : note,
          ),
        },
      }));
      if (
        !(await waitPanelDraft({
          cardId: card.id,
          lifecycle: card.lifecycleId,
          words,
          row,
          source: { panel, view },
          pending,
          signal: abort.current.signal,
        }))
      )
        return false;
      const result = await api.send({ ...target, row, words });
      if (result.ok) {
        setRequestId(requestId);
        record(result.delivery);
        definitive = true;
        return true;
      }
      const released = await api.release(target);
      definitive = "released" in released || "delivery" in released;
      if ("delivery" in released) {
        setRequestId(requestId);
        record(released.delivery);
        return true;
      }
      setDelivery("refused");
      return false;
    } catch {
      try {
        const released = await api.release(target);
        definitive = "released" in released || "delivery" in released;
        if ("delivery" in released) {
          setRequestId(requestId);
          record(released.delivery);
          return true;
        }
        if ("released" in released) setDelivery("refused");
        else setDelivery("unknown");
      } catch {
        setDelivery("unknown");
      }
      return false;
    } finally {
      inFlight.current = false;
      setWorking(false);
      if (
        definitive ||
        !useShellStore
          .getState()
          .replyNotes[card.id]?.some((note) => note.panelDelivery?.requestId === requestId)
      )
        onPending(false);
    }
  };
  const answered =
    messageId !== null &&
    messages?.some(
      (message) =>
        message.who === "crewmate" && !message.contributor && message.answersMessage === messageId,
    );
  const words = answered
    ? m.panelThreadAnswered()
    : delivery === "queued"
      ? m.panelThreadQueued()
      : delivery === "delivered"
        ? m.panelThreadDelivered()
        : delivery === "refused"
          ? m.panelThreadRefused()
          : delivery === "unknown"
            ? m.panelThreadUnknown()
            : null;
  const recover = async () => {
    const api = window.infinitary.panelThread;
    if (!api || !marker || working) return;
    setWorking(true);
    try {
      const target = {
        panel,
        view,
        mount,
        bindingId: marker.bindingId,
        requestId: marker.requestId,
      };
      const result = await api.release(target);
      if ("released" in result) {
        setDelivery("refused");
        onPending(false);
      } else if ("delivery" in result) {
        setRequestId(marker.requestId);
        record(result.delivery);
      } else setDelivery("unknown");
    } catch {
      setDelivery("unknown");
    } finally {
      setWorking(false);
    }
  };
  const revoke = async () => {
    const api = window.infinitary.panelThread;
    if (!api) return;
    try {
      const result = await api.revoke({ panel, view, mount, bindingId });
      if (!result.changed) setDelivery("unknown");
    } catch {
      setDelivery("unknown");
    }
  };
  return (
    <div
      data-panel-thread-conversation=""
      style={{
        display: "flex",
        flexDirection: "column",
        flex: "1 1 auto",
        minHeight: 0,
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Button variant="ghost" disabled={working || !!marker} onClick={() => void revoke()}>
          {m.panelThreadDisconnect()}
        </Button>
      </div>
      <CardThread cardId={card.id} card={liveCard} style={{ flex: "1 1 auto" }} />
      {words && (
        <p role="status" style={{ margin: "var(--space-2)" }}>
          {words}
        </p>
      )}
      {delivery === "unknown" && marker && (
        <Button variant="secondary" disabled={working} onClick={() => void recover()}>
          {m.panelThreadRecover()}
        </Button>
      )}
      {row && (
        <details>
          <summary>{m.panelThreadContext()}</summary>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{row.snapshot}</p>
        </details>
      )}
      <ReplyRow
        cardId={card.id}
        chat
        inThread
        panelSend={send}
        panelCanSend={!!row && notes.length === 1 && !marker}
      />
    </div>
  );
}
