import type { CardDraft } from "@shared/cardDrafts";
import type { PanelThreadRow } from "@shared/panelThread";

/** Wait for the native draft owner to publish the exact row and words, without polling. */
export function waitPanelDraft(input: {
  cardId: string;
  lifecycle: string | undefined;
  words: string;
  row: PanelThreadRow;
  source: { panel: string; view: string };
  pending?: { requestId: string; bindingId: string };
  signal: AbortSignal;
}): Promise<boolean> {
  const cards = window.infinitary.cards;
  const read = cards.drafts;
  const watch = cards.onDraft;
  if (!read || !watch || input.signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    let stop = () => {};
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      stop();
      input.signal.removeEventListener("abort", abort);
      resolve(value);
    };
    const abort = () => finish(false);
    const observe = (draft: CardDraft) => {
      if (draft.cardId !== input.cardId || draft.lifecycle !== input.lifecycle) return;
      if (
        draft.notes.some(
          (note) =>
            note.panelRowSource &&
            (note.panelRowSource.panel !== input.source.panel ||
              note.panelRowSource.view !== input.source.view),
        )
      ) {
        finish(false);
        return;
      }
      if (draft.words !== input.words) return;
      const matching =
        draft.notes.length === 1 &&
        draft.notes.some(
          (note) =>
            note.panelRowSource?.panel === input.source.panel &&
            note.panelRowSource.view === input.source.view &&
            note.row?.id === input.row.id &&
            note.row.label === input.row.label &&
            note.row.snapshot === input.row.snapshot &&
            (input.pending
              ? note.panelDelivery?.requestId === input.pending.requestId &&
                note.panelDelivery.bindingId === input.pending.bindingId
              : note.panelDelivery === undefined),
        );
      if (matching) finish(true);
    };
    stop = watch(observe);
    if (done) {
      stop();
      return;
    }
    input.signal.addEventListener("abort", abort, { once: true });
    void read().then(
      (drafts) => drafts.forEach(observe),
      () => finish(false),
    );
  });
}
