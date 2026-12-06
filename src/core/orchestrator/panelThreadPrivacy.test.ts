import { describe, expect, it } from "vitest";
import { fakeCrewmate, reboot, setup } from "../../../tests/helpers/crewHarness";
import { PanelThreadBindings } from "../storage/panelThreadBindings";
import { PanelThreadDeliveries } from "../storage/panelThreadDeliveries";
import { seedTask } from "../tasks/seedTask";

describe("approved panel question privacy", () => {
  it("keeps undelivered row questions out of the feed and first mate's guidance", async () => {
    const h = setup(fakeCrewmate());
    seedTask(h.tasks, { id: "reader-task", title: "Answer reading questions", status: "idle" });
    h.supervisor.cards.put({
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
    const bindings = new PanelThreadBindings(h.db);
    const target = bindings.prepare({
      panel: "reading-list",
      view: "reader",
      task: "reader-task",
      card: "reader-anchor",
      lifecycle: "anchor-life",
    });
    bindings.confirm(target.panel, target.view, target.id);
    const deliveries = new PanelThreadDeliveries(h.db, bindings, h.inbox);
    const request = {
      id: "send-1",
      panel: target.panel,
      view: target.view,
      bindingId: target.id,
      payloadHash: "hash",
    };
    let publish: (() => void) | undefined;
    const beforePush = h.threads.length;
    const rejected = deliveries.accept(
      { ...request, id: "send-rejected" },
      () => true,
      () => {
        const message = h.supervisor.cards.addMessage(
          target.card,
          "captain",
          "Which edition is this?",
          undefined,
          undefined,
          undefined,
          false,
          { captainText: "Which edition is this?" },
          (effect) => {
            publish = effect;
          },
        );
        return {
          messageId: message.id,
          inboxId: h.inbox.enqueue("firstmate", "wrong recipient", undefined, "captain"),
        };
      },
    );
    expect(rejected.ok).toBe(false);
    expect(h.threads).toHaveLength(beforePush);
    expect(h.cardStore.messages(target.card)).toHaveLength(0);
    publish = undefined;
    const result = deliveries.accept(
      request,
      () => true,
      () => {
        const message = h.supervisor.cards.addMessage(
          target.card,
          "captain",
          "Which edition is this?",
          undefined,
          undefined,
          undefined,
          false,
          { captainText: "Which edition is this?" },
          (effect) => {
            publish = effect;
          },
        );
        return {
          messageId: message.id,
          inboxId: h.inbox.enqueue(target.task, {
            facts: {
              kind: "thread-reply",
              card: {
                id: target.card,
                title: "Reading questions",
                messageId: message.id,
                lifecycle: target.lifecycle,
              },
              words: "Which edition is this?",
            },
          }),
        };
      },
    );
    if (!result.ok) throw new Error("Expected a queued delivery");
    expect(h.threads).toHaveLength(beforePush);
    if (!publish) throw new Error("Expected a deferred thread push");
    (publish as () => void)();
    expect(h.threads.length).toBeGreaterThan(beforePush);
    expect(h.threads.at(-1)?.messages.map((message) => message.text)).toEqual([
      "Which edition is this?",
    ]);
    const events: unknown[] = [];
    const supervisor = reboot(h, h.sessions.open, {
      inbox: h.inbox,
      panelThreadDeliveries: deliveries,
      broadcastEvent: (event) => events.push(event),
    });
    const wakes: unknown[] = [];
    supervisor.setFirstmateHooks({
      notifyOp: (wake) => {
        wakes.push(wake);
      },
      retryConverse: () => {},
    });
    try {
      const row = h.inbox.get(result.delivery.inboxId);
      if (!row) throw new Error("The queued delivery is missing");
      supervisor.watch.recordUndeliveredGuidance(
        target.task,
        "Answer reading questions",
        "the task ended",
        [row],
      );
      expect(deliveries.get(request.id)?.state).toBe("refused");
      expect(JSON.stringify(events)).not.toContain("Which edition is this?");
      expect(JSON.stringify(h.tasks.timeline(target.task))).not.toContain("Which edition is this?");
      h.inbox.spend(row.id, 3);
      await supervisor.watch.sweepTaskLane(target.task, Date.now());
      expect(deliveries.get(request.id)?.state).toBe("refused");
      expect(h.inbox.get(row.id)?.escalatedAt).not.toBeNull();
      expect(wakes).toEqual([]);
      expect(JSON.stringify(events)).not.toContain("Which edition is this?");
    } finally {
      await supervisor.disposeAll();
      await h.supervisor.disposeAll();
      deliveries.dispose();
      h.db.close();
    }
  });
});
