import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PanelThreadBindings } from "../storage/panelThreadBindings";
import { PanelThreadDeliveries } from "../storage/panelThreadDeliveries";
import { seedTask } from "../tasks/seedTask";
import { PanelThreadAuthority } from "./panelThreadAuthority";
import { PanelThreadCoordinator } from "./panelThreadCoordinator";
import { PanelThreadViews } from "./panelThreadViews";
import { panelThreadWaitTarget } from "./panelThreadWaiting";
import { PersonalExtensions } from "./personalExtensions";
import { PersonalStore } from "./personalStore";

describe("approved native panel send", () => {
  it("queues one correlated reply for the mounted view and refuses it after revocation", async () => {
    const h = setup(fakeCrewmate());
    const root = scratchDir("panel-thread-send-");
    const workspaceDir = join(root, "personal");
    const folder = join(workspaceDir, "reading-list");
    mkdirSync(join(folder, "cards"), { recursive: true });
    writeFileSync(join(folder, "panel.tsx"), "export default () => null;");
    writeFileSync(join(folder, "cards", "reader.tsx"), "export default () => null;");
    writeFileSync(join(folder, "manifest.json"), JSON.stringify({ threadViews: ["reader"] }));
    const personal = await PersonalExtensions.start({
      workspaceDir,
      cacheRoot: join(root, "cache"),
      store: new PersonalStore(h.db),
      tasks: h.tasks,
      emit: () => {},
      watch: false,
    });
    const bindings = new PanelThreadBindings(h.db);
    const deliveries = new PanelThreadDeliveries(h.db, bindings, h.inbox);
    try {
      seedTask(h.tasks, { id: "reader-task", title: "Answer reading questions", status: "idle" });
      h.supervisor.hostOps.moveToBacklog("reader-task", {
        actor: "firstmate",
        via: "tool",
        decision: null,
      });
      h.supervisor.cards.put({
        id: "reader-anchor",
        taskId: "reader-task",
        author: "crewmate",
        title: "Reading questions",
        meta: "crewmate",
        body: "Ask about a reading item.",
        priority: 30,
        actions: [],
        status: "ready",
        createdAt: 1_000,
      });
      const lifecycle = h.supervisor.cards.get("reader-anchor")?.lifecycleId;
      if (!lifecycle) throw new Error("The anchor has no lifecycle");
      const binding = bindings.prepare({
        panel: "reading-list",
        view: "reader",
        task: "reader-task",
        card: "reader-anchor",
        lifecycle,
      });
      const authority = new PanelThreadAuthority(bindings, personal, h.tasks, h.supervisor.cards);
      const gone: (() => void)[] = [];
      const homeWindow = { show: () => {}, onGone: (listener: () => void) => gone.push(listener) };
      const anotherWindow = { show: () => {}, onGone: () => {} };
      const woken: string[] = [];
      const views = new PanelThreadViews(
        personal,
        bindings,
        authority,
        new PanelThreadCoordinator(bindings, authority),
        deliveries,
        h.cardDrafts,
        h.supervisor.cards,
        h.inbox,
        (task, inboxId) => h.supervisor.facts.admit(task, inboxId),
        (task) => woken.push(task),
      );
      const opened = views.open(homeWindow, {
        panel: binding.panel,
        view: binding.view,
        card: "reading-card",
      });
      if (!("mount" in opened)) throw new Error("The personal view was not mounted");
      const mount = opened.mount;
      expect(views.read(anotherWindow, binding.panel, binding.view, mount)).toEqual({
        refusal: "mount-unavailable",
      });
      expect(views.proposal(homeWindow, binding.panel, binding.view, mount)).toMatchObject({
        proposal: binding,
      });
      expect(views.confirm(anotherWindow, binding.panel, binding.view, mount, binding.id)).toEqual({
        ok: false,
        reason: "mount-unavailable",
      });
      expect(
        panelThreadWaitTarget(bindings, authority, "reader-task", binding.panel, binding.view),
      ).toEqual({ card: binding.card, lifecycle });
      expect(
        panelThreadWaitTarget(bindings, authority, "other-task", binding.panel, binding.view),
      ).toBeUndefined();
      expect(views.confirm(homeWindow, binding.panel, binding.view, mount, binding.id)).toEqual({
        ok: true,
        binding,
      });
      expect(views.read(homeWindow, binding.panel, binding.view, mount)).toMatchObject({
        bindingId: binding.id,
      });
      const input = {
        requestId: "question-1",
        panel: binding.panel,
        view: binding.view,
        bindingId: binding.id,
        mount,
        row: { id: "book-7", label: "The Left Hand of Darkness", snapshot: "Le Guin; paperback" },
        words: "  Which edition is this?  ",
      };
      const saved = h.cardDrafts.change(binding.card, {
        since: 0,
        lifecycle,
        words: input.words,
        notes: [
          {
            start: 0,
            key: `panel-row:${input.row.id}`,
            kind: "panel-row",
            excerpt: input.row.label,
            comment: "",
            line: 1,
            row: input.row,
            panelRowSource: { panel: input.panel, view: input.view },
            panelDelivery: { requestId: input.requestId, bindingId: binding.id },
          },
        ],
      });
      expect(saved).toHaveProperty("draft");
      expect(
        h.cardDrafts.matchesPanelDelivery(
          binding.card,
          lifecycle,
          input.requestId,
          binding.id,
          input.row,
          input.words,
          { panel: "another-list", view: input.view },
        ),
      ).toBe(false);
      const first = views.send(homeWindow, input);
      if (!first.ok) throw new Error(`Send refused: ${first.reason}`);
      expect(first.delivery.state).toBe("queued");
      expect(h.supervisor.facts.inBacklog("reader-task")).toBe(true);
      expect(h.supervisor.facts.admitted("reader-task")).toBe(first.delivery.inboxId);
      expect(
        views.status(homeWindow, binding.panel, binding.view, mount, binding.id, input.requestId),
      ).toEqual({ delivery: first.delivery });
      expect(
        views.status(
          anotherWindow,
          binding.panel,
          binding.view,
          mount,
          binding.id,
          input.requestId,
        ),
      ).toEqual({ refusal: "mount-unavailable" });
      expect(h.cardStore.messages(binding.card)).toHaveLength(1);
      const message = h.cardStore.messages(binding.card)[0];
      if (!message) throw new Error("The accepted reply was not recorded");
      expect(message.text).toBe("  Which edition is this?  ");
      expect(message.notes?.[0]?.row).toEqual(input.row);
      const acceptedDraft = h.cardDrafts.read().find((draft) => draft.cardId === binding.card);
      expect(acceptedDraft?.words).toBe("");
      expect(acceptedDraft?.notes ?? []).toEqual([]);
      const lane = h.inbox.get(first.delivery.inboxId);
      expect(lane?.recipient).toBe("reader-task");
      expect(lane?.facts).toMatchObject({
        kind: "thread-reply",
        card: { id: "reader-anchor", messageId: message.id, lifecycle },
        words: "  Which edition is this?  ",
        notes: [{ row: input.row }],
      });
      expect(views.send(homeWindow, input)).toEqual(first);
      expect(views.send(homeWindow, { ...input, words: "A different question" })).toEqual({
        ok: false,
        reason: "request-changed",
      });
      expect(
        views.send(homeWindow, { ...input, row: { ...input.row, task: "another-task" } }),
      ).toEqual({
        ok: false,
        reason: "invalid-input",
      });
      expect(h.cardStore.messages(binding.card)).toHaveLength(1);
      expect(h.inbox.allFor("reader-task")).toHaveLength(1);
      expect(woken).toEqual(["reader-task", "reader-task"]);
      expect(views.close(anotherWindow, mount)).toBe(false);
      expect(views.close(homeWindow, mount)).toBe(true);
      expect(views.send(homeWindow, input)).toEqual({ ok: false, reason: "mount-unavailable" });
      const reopened = views.open(homeWindow, {
        panel: binding.panel,
        view: binding.view,
        card: "reading-card",
      });
      if (!("mount" in reopened)) throw new Error("The personal view was not reopened");
      expect(
        views.release(
          homeWindow,
          binding.panel,
          binding.view,
          reopened.mount,
          binding.id,
          input.requestId,
        ),
      ).toEqual({ delivery: first.delivery });
      const current = h.cardDrafts.read().find((draft) => draft.cardId === binding.card);
      if (!current) throw new Error("Expected the card's native draft");
      const savedAgain = h.cardDrafts.change(binding.card, {
        since: current.revision,
        lifecycle,
        words: "Is the translation complete?",
        notes: [
          {
            start: 0,
            key: `panel-row:${input.row.id}`,
            kind: "panel-row",
            excerpt: input.row.label,
            comment: "",
            line: 1,
            row: input.row,
            panelRowSource: { panel: input.panel, view: input.view },
            panelDelivery: { requestId: "question-2", bindingId: binding.id },
          },
        ],
      });
      expect(savedAgain).toHaveProperty("draft");
      bindings.revoke(binding.panel, binding.view, binding.id);
      expect(
        panelThreadWaitTarget(bindings, authority, "reader-task", binding.panel, binding.view),
      ).toBeUndefined();
      expect(
        views.release(
          anotherWindow,
          binding.panel,
          binding.view,
          reopened.mount,
          binding.id,
          "question-2",
        ),
      ).toEqual({ refusal: "mount-unavailable" });
      expect(
        views.release(
          homeWindow,
          binding.panel,
          binding.view,
          reopened.mount,
          binding.id,
          "question-2",
        ),
      ).toEqual({ released: true });
      expect(h.cardDrafts.read().find((draft) => draft.cardId === binding.card)?.words).toBe(
        "Is the translation complete?",
      );
      expect(
        views.status(
          homeWindow,
          binding.panel,
          binding.view,
          reopened.mount,
          binding.id,
          input.requestId,
        ),
      ).toEqual({ delivery: first.delivery });
      expect(views.send(homeWindow, { ...input, mount: reopened.mount })).toEqual({
        ok: false,
        reason: "unbound",
      });
      h.inbox.ack([first.delivery.inboxId]);
      expect(
        views.status(
          homeWindow,
          binding.panel,
          binding.view,
          reopened.mount,
          binding.id,
          input.requestId,
        ),
      ).toMatchObject({ delivery: { state: "delivered", messageId: message.id } });
      const answer = h.supervisor.cards.addMessage(
        binding.card,
        "crewmate",
        "This is the paperback edition.",
        undefined,
        undefined,
        undefined,
        false,
        { answersMessage: message.id },
      );
      expect(answer.answersMessage).toBe(message.id);
      expect(h.cardStore.messages(binding.card).map((item) => item.text)).toEqual([
        "  Which edition is this?  ",
        "This is the paperback edition.",
      ]);
      const recoveredDraft = h.cardDrafts.read().find((draft) => draft.cardId === binding.card);
      if (!recoveredDraft) throw new Error("Expected the retained native draft");
      const marker = {
        requestId: "question-3",
        bindingId: binding.id,
        panel: binding.panel,
        view: binding.view,
      };
      expect(
        h.cardDrafts.change(binding.card, {
          since: recoveredDraft.revision,
          lifecycle,
          notes: recoveredDraft.notes.map((note) => ({ ...note, panelDelivery: marker })),
        }),
      ).toHaveProperty("draft");
      await personal.setEnabled(false);
      expect(
        views.status(
          homeWindow,
          binding.panel,
          binding.view,
          reopened.mount,
          binding.id,
          "question-3",
        ),
      ).toEqual({ refusal: "ungranted" });
      expect(views.recoverDraft(binding.card, "another-question")).toEqual({
        refusal: "draft-unavailable",
      });
      expect(views.recoverDraft(binding.card, "question-3")).toEqual({ released: true });
      expect(h.cardDrafts.read().find((draft) => draft.cardId === binding.card)?.words).toBe(
        "Is the translation complete?",
      );
      for (const listener of gone) listener();
      expect(views.read(homeWindow, binding.panel, binding.view, reopened.mount)).toEqual({
        refusal: "mount-unavailable",
      });
      expect(h.inbox.allFor("firstmate")).toHaveLength(0);
    } finally {
      deliveries.dispose();
      personal.dispose();
      await h.supervisor.disposeAll();
      h.db.close();
    }
  });
});
