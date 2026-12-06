import { createHash } from "node:crypto";
import type { CardNote } from "@shared/cardNotes";
import { CARD_REPLY_MAX_CHARS } from "@shared/cards";
import { parsePanelThreadRow } from "@shared/panelThread";
import type { CardDrafts } from "../orchestrator/cardDrafts";
import type { CardService } from "../orchestrator/cardService";
import type { InboxStore } from "../storage/inboxStore";
import type { PanelThreadDeliveries } from "../storage/panelThreadDeliveries";
import type { PanelThreadAuthority, PanelThreadRefusal } from "./panelThreadAuthority";

type SendInput = {
  requestId: string;
  panel: string;
  view: string;
  bindingId: string;
  mount: string;
  row: unknown;
  words: string;
};

type SendRefusal =
  | PanelThreadRefusal
  | "mount-unavailable"
  | "invalid-input"
  | "request-changed"
  | "not-accepted";

/** A native send writes one card line and its exact task lane before publishing either. */
export class PanelThreadSender {
  constructor(
    private readonly authority: PanelThreadAuthority,
    private readonly deliveries: PanelThreadDeliveries,
    private readonly drafts: CardDrafts,
    private readonly cards: Pick<CardService, "addMessage">,
    private readonly inbox: Pick<InboxStore, "enqueue">,
    private readonly visibleMount: (mount: string, panel: string, view: string) => boolean,
    private readonly admit: (taskId: string, inboxId: number) => void,
    private readonly wake: (taskId: string) => void,
  ) {}

  send(
    input: SendInput,
  ):
    | { ok: true; delivery: NonNullable<ReturnType<PanelThreadDeliveries["get"]>> }
    | { ok: false; reason: SendRefusal } {
    if (!this.visibleMount(input.mount, input.panel, input.view))
      return { ok: false, reason: "mount-unavailable" };
    const row = parsePanelThreadRow(input.row);
    const words = input.words;
    if (
      !row ||
      !words.trim() ||
      words.length > CARD_REPLY_MAX_CHARS ||
      !input.requestId ||
      input.requestId.length > 128
    )
      return { ok: false, reason: "invalid-input" };
    const target = this.authority.resolve(input.panel, input.view, input.bindingId);
    if (!target.ok) return target;
    const existing = this.deliveries.getForPanel(
      input.requestId,
      input.panel,
      input.view,
      input.bindingId,
    );
    if (
      !existing &&
      !this.drafts.matchesPanelDelivery(
        target.binding.card,
        target.binding.lifecycle,
        input.requestId,
        input.bindingId,
        row,
        words,
        { panel: input.panel, view: input.view },
      )
    ) {
      return { ok: false, reason: "not-accepted" };
    }
    const note: CardNote = {
      start: 0,
      key: `panel-row:${row.id}`,
      kind: "panel-row",
      excerpt: row.label,
      comment: "",
      line: 1,
      row,
      panelRowSource: { panel: input.panel, view: input.view },
    };
    const payloadHash = createHash("sha256")
      .update(JSON.stringify([input.bindingId, row, words]))
      .digest("hex");
    let publish: (() => void) | undefined;
    let publishDraft: (() => void) | undefined;
    const result = this.deliveries.accept(
      {
        id: input.requestId,
        panel: input.panel,
        view: input.view,
        bindingId: input.bindingId,
        payloadHash,
      },
      () =>
        this.visibleMount(input.mount, input.panel, input.view) &&
        this.authority.resolve(input.panel, input.view, input.bindingId).ok,
      (binding) => {
        const message = this.cards.addMessage(
          binding.card,
          "captain",
          words,
          undefined,
          undefined,
          undefined,
          false,
          { notes: [note], captainText: words },
          (effect) => {
            publish = effect;
          },
        );
        const inboxId = this.inbox.enqueue(binding.task, {
          facts: {
            kind: "thread-reply",
            card: {
              id: binding.card,
              title: target.card.title,
              messageId: message.id,
              lifecycle: binding.lifecycle,
            },
            words,
            notes: [note],
          },
        });
        const resolved = this.drafts.resolvePanelDelivery(
          binding.card,
          binding.lifecycle,
          input.requestId,
          binding.id,
          true,
        );
        if (!("draft" in resolved))
          throw new Error("Panel question draft changed before acceptance");
        publishDraft = () => this.drafts.publishPanelDelivery(resolved.draft);
        return { messageId: message.id, inboxId };
      },
    );
    if (!result.ok) return result;
    if (publish) (publish as () => void)();
    if (publishDraft) (publishDraft as () => void)();
    if (result.delivery.state === "queued") {
      this.admit(target.binding.task, result.delivery.inboxId);
      this.wake(target.binding.task);
    }
    return result;
  }
}
