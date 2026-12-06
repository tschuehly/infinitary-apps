import { describe, expect, it, vi } from "vitest";
import { CardStore } from "./cardStore";
import { openInMemoryDatabase } from "./db";
import { InboxStore } from "./inboxStore";
import { PanelThreadBindings } from "./panelThreadBindings";
import { PanelThreadDeliveries } from "./panelThreadDeliveries";

describe("approved panel thread delivery correlation", () => {
  it("keeps one message and one exact task-lane row for a logical send", async () => {
    const db = openInMemoryDatabase();
    const cards = new CardStore(db);
    cards.upsert({
      id: "reader-anchor",
      taskId: "reader-task",
      author: "crewmate",
      priority: 30,
      title: "Reading questions",
      meta: "crewmate",
      body: "Ask about a reading item.",
      actions: [],
      status: "ready",
      createdAt: 1_000,
      lifecycleId: "anchor-life",
    });
    const inbox = new InboxStore(db);
    const bindings = new PanelThreadBindings(db);
    const proposal = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "reader-task",
      card: "reader-anchor",
      lifecycle: "anchor-life",
    });
    bindings.confirm("reading-list", "reader", proposal.id);
    const updates: Array<[string, string, string | undefined]> = [];
    const deliveries = new PanelThreadDeliveries(db, bindings, inbox, (panel, view) => {
      updates.push([panel, view, deliveries.get("send-1")?.state]);
    });
    const request = {
      id: "send-1",
      panel: "reading-list",
      view: "reader",
      bindingId: proposal.id,
      payloadHash: "question-hash",
    };
    const write = () => {
      const message = cards.appendMessage({
        cardId: "reader-anchor",
        who: "captain",
        text: "Which edition is this?",
      });
      const inboxId = inbox.enqueue("reader-task", {
        facts: {
          kind: "thread-reply",
          card: {
            id: "reader-anchor",
            title: "Reading questions",
            messageId: message.id,
            lifecycle: "anchor-life",
          },
          words: "Which edition is this?",
        },
      });
      return { messageId: message.id, inboxId };
    };
    const first = deliveries.accept(request, () => true, write);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("Expected a queued delivery");
    expect(first.delivery.state).toBe("queued");
    expect(deliveries.accept(request, () => true, write)).toEqual(first);
    expect(deliveries.accept({ ...request, payloadHash: "different" }, () => true, write)).toEqual({
      ok: false,
      reason: "request-changed",
    });
    expect(cards.messages("reader-anchor")).toHaveLength(1);
    expect(inbox.allFor("reader-task")).toHaveLength(1);
    const withdrawn = deliveries.accept({ ...request, id: "send-withdrawn" }, () => true, write);
    if (!withdrawn.ok) throw new Error("Expected a second queued delivery");
    inbox.withdraw([withdrawn.delivery.inboxId]);
    inbox.ack([withdrawn.delivery.inboxId]);
    expect(deliveries.get("send-withdrawn")?.state).toBe("unknown");
    deliveries.refuseInboxRows([withdrawn.delivery.inboxId], 2_000);
    expect(deliveries.get("send-withdrawn")?.state).toBe("refused");
    bindings.revoke("reading-list", "reader", proposal.id);
    expect(deliveries.getForPanel("send-1", "reading-list", "reader", proposal.id)).toEqual(
      first.delivery,
    );
    expect(deliveries.getForPanel("send-1", "other-panel", "reader", proposal.id)).toBeUndefined();
    expect(
      deliveries.getForPanel("send-1", "reading-list", "reader", "other-binding"),
    ).toBeUndefined();
    expect(deliveries.accept(request, () => false, write)).toEqual(first);
    expect(deliveries.accept({ ...request, id: "send-2" }, () => true, write)).toEqual({
      ok: false,
      reason: "binding-changed",
    });
    inbox.markDelivered([first.delivery.inboxId]);
    expect(deliveries.get("send-1")?.state).toBe("queued");
    expect(() =>
      db.transaction(() => {
        inbox.ack([first.delivery.inboxId]);
        throw new Error("rollback");
      })(),
    ).toThrow("rollback");
    expect(deliveries.get("send-1")?.state).toBe("queued");
    expect(inbox.get(first.delivery.inboxId)?.recipient).toBe("reader-task");
    await Promise.resolve();
    expect(updates.at(-1)).toEqual(["reading-list", "reader", "queued"]);
    inbox.ack([first.delivery.inboxId]);
    await Promise.resolve();
    expect(updates.at(-1)).toEqual(["reading-list", "reader", "delivered"]);
    expect(deliveries.get("send-1")?.state).toBe("delivered");
    expect(inbox.get(first.delivery.inboxId)).toBeUndefined();
    deliveries.dispose();
    db.close();
  });

  it("rolls back a message if its row goes to a different recipient", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = openInMemoryDatabase();
    const cards = new CardStore(db);
    cards.upsert({
      id: "anchor",
      taskId: "reader-task",
      author: "crewmate",
      priority: 30,
      title: "Reading questions",
      meta: "crewmate",
      body: "Ask about a reading item.",
      actions: [],
      status: "ready",
      createdAt: 1_000,
      lifecycleId: "anchor-life",
    });
    const inbox = new InboxStore(db);
    const bindings = new PanelThreadBindings(db);
    const proposal = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "reader-task",
      card: "anchor",
      lifecycle: "anchor-life",
    });
    bindings.confirm("reading-list", "reader", proposal.id);
    const deliveries = new PanelThreadDeliveries(db, bindings, inbox);
    const result = deliveries.accept(
      {
        id: "send-1",
        panel: "reading-list",
        view: "reader",
        bindingId: proposal.id,
        payloadHash: "question-hash",
      },
      () => true,
      () => {
        const message = cards.appendMessage({
          cardId: "anchor",
          who: "captain",
          text: "Which edition is this?",
        });
        const inboxId = inbox.enqueue("firstmate", {
          facts: {
            kind: "thread-reply",
            card: {
              id: "anchor",
              title: "Reading questions",
              messageId: message.id,
              lifecycle: "anchor-life",
            },
            words: "Which edition is this?",
          },
        });
        return { messageId: message.id, inboxId };
      },
    );
    expect(result).toEqual({ ok: false, reason: "not-accepted" });
    expect(cards.messages("anchor")).toEqual([]);
    expect(inbox.allFor("firstmate")).toEqual([]);
    expect(deliveries.get("send-1")).toBeUndefined();
    expect(log).toHaveBeenCalledWith("[panel-thread] Could not record a delivery", "Error");
    log.mockRestore();
    deliveries.dispose();
    db.close();
  });
});
