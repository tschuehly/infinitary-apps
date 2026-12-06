import { mapGuidance } from "../orchestrator/wakes";
import type { AppDatabase } from "./db";
import type { InboxStore } from "./inboxStore";
import type { PanelThreadBinding, PanelThreadBindings } from "./panelThreadBindings";

export type PanelThreadDelivery = {
  requestId: string;
  bindingId: string;
  payloadHash: string;
  messageId: number;
  inboxId: number;
  state: "queued" | "delivered" | "refused" | "unknown";
};

type DeliveryRow = {
  request_id: string;
  binding_id: string;
  payload_hash: string;
  message_id: number;
  inbox_id: number;
  handled_at: number | null;
  refused_at: number | null;
};

export type PanelThreadAcceptance =
  | { ok: true; delivery: PanelThreadDelivery }
  | { ok: false; reason: "binding-changed" | "request-changed" | "not-accepted" };

/** Keeps only send identity and delivery receipt; the card and Inbox own message content. */
export class PanelThreadDeliveries {
  private readonly stopAcknowledgements: () => void;
  private disposed = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly bindings: PanelThreadBindings,
    private readonly inbox: InboxStore,
    private readonly changed: (panel: string, view: string) => void = () => {},
  ) {
    this.stopAcknowledgements = inbox.onAcknowledged((ids, at) => this.handled(ids, at));
  }

  dispose(): void {
    this.disposed = true;
    this.stopAcknowledgements();
  }

  get(requestId: string): PanelThreadDelivery | undefined {
    const row = this.db
      // i18n-exempt: SQL, never shown
      .prepare("SELECT * FROM panel_thread_deliveries WHERE request_id = ?")
      .get(requestId) as DeliveryRow | undefined;
    return (
      row && {
        requestId: row.request_id,
        bindingId: row.binding_id,
        payloadHash: row.payload_hash,
        messageId: row.message_id,
        inboxId: row.inbox_id,
        state:
          row.handled_at !== null
            ? "delivered"
            : row.refused_at !== null
              ? "refused"
              : this.inbox.get(row.inbox_id)
                ? "queued"
                : "unknown",
      }
    );
  }

  getForPanel(
    requestId: string,
    panel: string,
    view: string,
    bindingId: string,
  ): PanelThreadDelivery | undefined {
    const owned = this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        "SELECT 1 FROM panel_thread_deliveries WHERE request_id = ? AND panel = ? AND view = ? AND binding_id = ?",
      )
      .get(requestId, panel, view, bindingId);
    return owned ? this.get(requestId) : undefined;
  }

  accept(
    request: { id: string; panel: string; view: string; bindingId: string; payloadHash: string },
    authorize: (binding: PanelThreadBinding) => boolean,
    write: (binding: PanelThreadBinding) => { messageId: number; inboxId: number },
  ): PanelThreadAcceptance {
    try {
      return this.db.transaction((): PanelThreadAcceptance => {
        const existing = this.get(request.id);
        if (existing) {
          return existing.bindingId === request.bindingId &&
            existing.payloadHash === request.payloadHash
            ? { ok: true, delivery: existing }
            : { ok: false, reason: "request-changed" };
        }
        const binding = this.bindings.active(request.panel, request.view);
        if (!binding || binding.id !== request.bindingId || !authorize(binding)) {
          return { ok: false, reason: "binding-changed" };
        }
        const written = write(binding);
        const message = this.db
          // i18n-exempt: SQL, never shown
          .prepare("SELECT card_id, who FROM card_messages WHERE id = ?")
          .get(written.messageId) as { card_id: string; who: string } | undefined;
        const row = this.inbox.get(written.inboxId);
        let correlated = false;
        if (row?.facts) {
          mapGuidance(row.facts, (facts) => {
            if (facts.kind === "thread-reply") {
              correlated =
                facts.card.id === binding.card &&
                facts.card.messageId === written.messageId &&
                facts.card.lifecycle === binding.lifecycle;
            }
            return facts;
          });
        }
        if (
          message?.card_id !== binding.card ||
          message.who !== "captain" ||
          row?.recipient !== binding.task ||
          !correlated
        ) {
          throw new Error(
            "Panel thread delivery did not record its matching message and task lane",
          );
        }
        this.db
          // i18n-exempt: SQL, never shown
          .prepare(`
          INSERT INTO panel_thread_deliveries
            (request_id, panel, view, binding_id, payload_hash, message_id, inbox_id)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
          .run(
            request.id,
            request.panel,
            request.view,
            binding.id,
            request.payloadHash,
            written.messageId,
            written.inboxId,
          );
        const delivery = this.get(request.id);
        if (!delivery) throw new Error("Panel thread delivery receipt was not recorded");
        return { ok: true, delivery };
      })();
    } catch (error) {
      console.error(
        "[panel-thread] Could not record a delivery",
        error instanceof Error ? error.name : "unknown error",
      );
      return { ok: false, reason: "not-accepted" };
    }
  }

  ownsInboxRow(id: number): boolean {
    // i18n-exempt: SQL, never shown
    return (
      this.db.prepare("SELECT 1 FROM panel_thread_deliveries WHERE inbox_id = ?").get(id) !==
      undefined
    );
  }

  refuseInboxRows(ids: readonly number[], at: number): void {
    const update = this.db.prepare(
      // i18n-exempt: SQL, never shown
      "UPDATE panel_thread_deliveries SET refused_at = COALESCE(refused_at, ?) WHERE inbox_id = ? AND handled_at IS NULL",
    );
    for (const id of ids) update.run(at, id);
    this.notify(ids);
  }

  private notify(ids: readonly number[]): void {
    if (ids.length === 0) return;
    queueMicrotask(() => {
      if (this.disposed) return;
      const find = this.db.prepare(
        // i18n-exempt: SQL, never shown
        "SELECT panel, view FROM panel_thread_deliveries WHERE inbox_id = ?",
      );
      const targets = new Set<string>();
      for (const id of ids) {
        const row = find.get(id) as { panel: string; view: string } | undefined;
        if (row) targets.add(JSON.stringify([row.panel, row.view]));
      }
      for (const target of targets) {
        const [panel, view] = JSON.parse(target) as [string, string];
        this.changed(panel, view);
      }
    });
  }

  private handled(inboxIds: readonly number[], at: number): void {
    const update = this.db.prepare(
      // i18n-exempt: SQL, never shown
      "UPDATE panel_thread_deliveries SET handled_at = COALESCE(handled_at, ?) WHERE inbox_id = ? AND EXISTS (SELECT 1 FROM inbox WHERE id = ?)",
    );
    for (const id of inboxIds) update.run(at, id, id);
    this.notify(inboxIds);
  }
}
