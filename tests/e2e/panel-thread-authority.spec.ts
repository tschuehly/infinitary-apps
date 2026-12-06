import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { panelHeaderButton, shownPanelCard } from "./panelCards";
import { seedPanelThread } from "./panelThreadFixture";

// The approved panel plan refuses a disconnected binding and ungranted view.
test("refuses an ungranted view and a disconnected binding", async () => {
  const userDataDir = scratchDir("infinitary-panel-authority-");
  seedPanelThread(userDataDir);
  const home = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await panelHeaderButton(home.page, "reading-list", "open").click();
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const results = await home.page.evaluate(async () => {
      const api = window.infinitary.panelThread;
      if (!api) throw new Error("Panel thread API is unavailable");
      const ungranted = await api.open({ panel: "reading-list", view: "other", card: "reader" });
      const opened = await api.open({ panel: "reading-list", view: "reader", card: "reader" });
      if (!("mount" in opened)) throw new Error("Granted view did not open");
      const target = { panel: "reading-list", view: "reader", mount: opened.mount };
      const before = await api.read(target);
      if (!("bindingId" in before)) throw new Error("Connected view has no binding");
      const revoked = await api.revoke({ ...target, bindingId: before.bindingId });
      const after = await api.read(target);
      const send = await api.send({
        ...target,
        bindingId: before.bindingId,
        requestId: "after-revoke",
        row: { id: "book-17", label: "The Left Hand of Darkness", snapshot: "Le Guin; paperback" },
        words: "Which edition is this?",
      });
      await api.close(opened.mount);
      return { ungranted, revoked, after, send };
    });
    expect(results.ungranted).toEqual({ refusal: "ungranted" });
    expect(results.revoked).toEqual({ changed: true });
    expect(results.after).toEqual({ refusal: "unbound" });
    expect(results.send.ok).toBe(false);
    expect(
      (await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))).messages,
    ).toHaveLength(0);
  } finally {
    await home.close();
  }
});

// The approved panel plan rejects a target after its anchor card closes.
test("refuses the connected target after its anchor closes", async () => {
  const userDataDir = scratchDir("infinitary-panel-closed-");
  seedPanelThread(userDataDir);
  const home = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await panelHeaderButton(home.page, "reading-list", "open").click();
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const result = await home.page.evaluate(async () => {
      const api = window.infinitary.panelThread;
      if (!api) throw new Error("Panel thread API is unavailable");
      const opened = await api.open({ panel: "reading-list", view: "reader", card: "reader" });
      if (!("mount" in opened)) throw new Error("Granted view did not open");
      const target = { panel: "reading-list", view: "reader", mount: opened.mount };
      const before = await api.read(target);
      if (!("bindingId" in before)) throw new Error("Connected view has no binding");
      await window.infinitary.cards.noteDone("reader-anchor");
      const after = await api.read(target);
      const send = await api.send({
        ...target,
        bindingId: before.bindingId,
        requestId: "after-close",
        row: { id: "book-17", label: "The Left Hand of Darkness", snapshot: "Le Guin; paperback" },
        words: "Which edition is this?",
      });
      await api.close(opened.mount);
      return { after, send };
    });
    expect(result.after).toHaveProperty("refusal");
    expect(result.send.ok).toBe(false);
    expect(
      (await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))).messages,
    ).toHaveLength(0);
  } finally {
    await home.close();
  }
});

// The approved panel plan rejects a stale binding identity.
test("refuses a stale binding identity", async () => {
  const userDataDir = scratchDir("infinitary-panel-stale-");
  seedPanelThread(userDataDir);
  const home = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await panelHeaderButton(home.page, "reading-list", "open").click();
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const result = await home.page.evaluate(async () => {
      const api = window.infinitary.panelThread;
      if (!api) throw new Error("Panel thread API is unavailable");
      const opened = await api.open({ panel: "reading-list", view: "reader", card: "reader" });
      if (!("mount" in opened)) throw new Error("Granted view did not open");
      const target = { panel: "reading-list", view: "reader", mount: opened.mount };
      const before = await api.read(target);
      if (!("bindingId" in before)) throw new Error("Connected view has no binding");
      const send = await api.send({
        ...target,
        bindingId: "an-older-binding",
        requestId: "stale-binding",
        row: { id: "book-17", label: "The Left Hand of Darkness", snapshot: "Le Guin; paperback" },
        words: "Which edition is this?",
      });
      await api.close(opened.mount);
      return send;
    });
    expect(result).toEqual({ ok: false, reason: "binding-changed" });
    expect(
      (await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))).messages,
    ).toHaveLength(0);
  } finally {
    await home.close();
  }
});

// The approved panel plan replaces a confirmed binding only after explicit confirmation.
test("confirms a replacement and rejects the previous binding", async () => {
  const userDataDir = scratchDir("infinitary-panel-replacement-");
  seedPanelThread(userDataDir);
  let home = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await panelHeaderButton(home.page, "reading-list", "open").click();
    await shownPanelCard(home.page, "reading-list", "reader")
      .getByRole("button", { name: "Connect", exact: true })
      .click();
    const oldBinding = await home.page.evaluate(async () => {
      const api = window.infinitary.panelThread;
      if (!api) throw new Error("Panel thread API is unavailable");
      const opened = await api.open({ panel: "reading-list", view: "reader", card: "reader" });
      if (!("mount" in opened)) throw new Error("Granted view did not open");
      const result = await api.read({ panel: "reading-list", view: "reader", mount: opened.mount });
      await api.close(opened.mount);
      if (!("bindingId" in result)) throw new Error("Connected view has no binding");
      return result.bindingId;
    });
    await home.close();
    const { openDatabase } = await import("../../src/core/storage/db");
    const { PanelThreadBindings } = await import("../../src/core/storage/panelThreadBindings");
    const { CardStore } = await import("../../src/core/storage/cardStore");
    const { TaskService } = await import("../../src/core/tasks/taskService");
    const { seedTask } = await import("../../src/core/tasks/seedTask");
    const db = openDatabase(userDataDir);
    try {
      seedTask(new TaskService({ db, strict: true }), {
        id: "second-reader",
        title: "Answer other reading questions",
        status: "idle",
      });
      new CardStore(db).upsert({
        id: "second-anchor",
        taskId: "second-reader",
        author: "crewmate",
        title: "Other reading questions",
        meta: "crewmate",
        body: "Ask another reader.",
        priority: 30,
        actions: [],
        status: "ready",
        createdAt: 1001,
        lifecycleId: "opening-2",
        offerId: "offer-2",
      });
      new PanelThreadBindings(db).prepare({
        panel: "reading-list",
        view: "reader",
        task: "second-reader",
        card: "second-anchor",
        lifecycle: "opening-2",
      });
    } finally {
      db.close();
    }
    home = await launchApp({ userDataDir, withMockProvider: true });
    await panelHeaderButton(home.page, "reading-list", "open").click();
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    const prior = await home.page.evaluate(async () => {
      const api = window.infinitary.panelThread;
      if (!api) throw new Error("Panel thread API is unavailable");
      const opened = await api.open({ panel: "reading-list", view: "reader", card: "reader" });
      if (!("mount" in opened)) throw new Error("Granted view did not open");
      const result = await api.read({ panel: "reading-list", view: "reader", mount: opened.mount });
      await api.close(opened.mount);
      return result;
    });
    if (!("bindingId" in prior)) throw new Error("Previous binding missing before confirmation");
    expect(prior.bindingId).toBe(oldBinding);
    expect(prior.thread.cardId).toBe("reader-anchor");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const result = await home.page.evaluate(async (previous) => {
      const api = window.infinitary.panelThread;
      if (!api) throw new Error("Panel thread API is unavailable");
      const opened = await api.open({ panel: "reading-list", view: "reader", card: "reader" });
      if (!("mount" in opened)) throw new Error("Granted view did not open");
      const target = { panel: "reading-list", view: "reader", mount: opened.mount };
      const current = await api.read(target);
      const stale = await api.send({
        ...target,
        bindingId: previous,
        requestId: "replaced-binding",
        row: { id: "book-17", label: "The Left Hand of Darkness", snapshot: "Le Guin; paperback" },
        words: "Which edition is this?",
      });
      await api.close(opened.mount);
      return { current, stale };
    }, oldBinding);
    expect(result.current).toHaveProperty("bindingId");
    if (!("bindingId" in result.current)) throw new Error("Replacement missing");
    expect(result.current.bindingId).not.toBe(oldBinding);
    expect(result.current.thread.cardId).toBe("second-anchor");
    expect(result.stale).toEqual({ ok: false, reason: "binding-changed" });
  } finally {
    await home.close();
  }
});
