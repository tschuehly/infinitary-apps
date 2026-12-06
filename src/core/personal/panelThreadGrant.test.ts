import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { PanelThreadBindings } from "../storage/panelThreadBindings";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { PanelThreadAuthority } from "./panelThreadAuthority";
import { PanelThreadCoordinator } from "./panelThreadCoordinator";
import { PersonalExtensions } from "./personalExtensions";
import { PersonalStore } from "./personalStore";

describe("approved personal panel thread grant", () => {
  it("requires a declared personal view and the confirmed live task and card lifecycle", async () => {
    const root = scratchDir("panel-thread-grant-");
    const workspaceDir = join(root, "personal");
    const folder = join(workspaceDir, "reading-list");
    mkdirSync(join(folder, "cards"), { recursive: true });
    writeFileSync(join(folder, "panel.tsx"), "export default () => null;");
    writeFileSync(join(folder, "cards", "reader.tsx"), "export default () => null;");
    writeFileSync(join(folder, "manifest.json"), JSON.stringify({ threadViews: ["reader"] }));
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true });
    const service = await PersonalExtensions.start({
      workspaceDir,
      cacheRoot: join(root, "cache"),
      store: new PersonalStore(db),
      tasks,
      emit: () => {},
      watch: false,
    });
    try {
      expect(service.panelThreadGrant("reading-list", "reader")).toBe(true);
      expect(
        service.snapshot().extensions.find((entry) => entry.id === "reading-list")?.threadViews,
      ).toEqual(["reader"]);
      expect(service.panelThreadGrant("reading-list", "other")).toBe(false);
      expect(service.panelThreadGrant("other", "reader")).toBe(false);
      seedTask(tasks, { id: "reader-task", title: "Answer reading questions", status: "idle" });
      const cards = new CardStore(db);
      const card = {
        id: "reader-anchor",
        taskId: "reader-task",
        author: "crewmate" as const,
        title: "Reading questions",
        meta: "crewmate",
        body: "Ask about a reading item.",
        priority: 30,
        actions: [],
        status: "ready" as const,
        createdAt: 1_000,
        lifecycleId: "reader-anchor-life",
      };
      cards.upsert(card);
      const bindings = new PanelThreadBindings(db);
      const authority = new PanelThreadAuthority(bindings, service, tasks, cards);
      const coordinator = new PanelThreadCoordinator(bindings, authority);
      const prepared = coordinator.prepare({
        panel: "reading-list",
        view: "reader",
        task: "reader-task",
        card: "reader-anchor",
        lifecycle: "reader-anchor-life",
      });
      if (!prepared.ok) throw new Error(`Proposal refused: ${prepared.reason}`);
      const proposal = prepared.binding;
      seedTask(tasks, { id: "waiting-task", title: "Read later", status: "queued" });
      expect(authority.checkTarget({ ...proposal, task: "waiting-task" })).toEqual({
        ok: false,
        reason: "task-unavailable",
      });
      expect(authority.resolve("reading-list", "reader", proposal.id)).toEqual({
        ok: false,
        reason: "unbound",
      });
      expect(coordinator.confirm("reading-list", "reader", proposal.id)).toEqual({
        ok: true,
        binding: proposal,
      });
      expect(authority.resolve("reading-list", "reader", proposal.id)).toMatchObject({
        ok: true,
        binding: proposal,
      });
      expect(authority.resolve("reading-list", "reader", "stale")).toEqual({
        ok: false,
        reason: "binding-changed",
      });
      const replacement = coordinator.prepare(proposal);
      if (!replacement.ok) throw new Error(`Replacement refused: ${replacement.reason}`);
      cards.upsert({ ...card, lifecycleId: "replacement-life" });
      expect(coordinator.confirm("reading-list", "reader", replacement.binding.id)).toEqual({
        ok: false,
        reason: "card-unavailable",
      });
      expect(bindings.active("reading-list", "reader")?.id).toBe(proposal.id);
      expect(authority.resolve("reading-list", "reader", proposal.id)).toEqual({
        ok: false,
        reason: "card-unavailable",
      });
      cards.upsert({ ...card, replies: false });
      expect(authority.resolve("reading-list", "reader", proposal.id)).toEqual({
        ok: false,
        reason: "card-unavailable",
      });
      cards.upsert({
        ...card,
        actions: [{ id: "accept", label: "Accept", variant: "primary" }],
      });
      expect(authority.resolve("reading-list", "reader", proposal.id)).toEqual({
        ok: false,
        reason: "card-unavailable",
      });
      cards.upsert(card);
      tasks.close("reader-task", { status: "dropped", reason: "cancelled", actor: "host" });
      expect(authority.resolve("reading-list", "reader", proposal.id)).toEqual({
        ok: false,
        reason: "task-closed",
      });
      writeFileSync(join(folder, "manifest.json"), JSON.stringify({ title: "Reading list" }));
      await service.refresh();
      expect(service.panelThreadGrant("reading-list", "reader")).toBe(false);
      expect(
        service.snapshot().extensions.find((entry) => entry.id === "reading-list")?.threadViews,
      ).toBeUndefined();
      expect(authority.resolve("reading-list", "reader", proposal.id)).toEqual({
        ok: false,
        reason: "ungranted",
      });
    } finally {
      service.dispose();
      db.close();
    }
  });
});
