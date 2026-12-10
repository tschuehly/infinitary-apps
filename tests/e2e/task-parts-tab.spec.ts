import { expect, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import * as m from "../../src/shared/i18n/messages.generated";
import { PARTS_TABS_SHOWN } from "../../src/shared/taskParts";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot } from "./pictures";
import { expandDock, openGroup, pressRow, recordCard, recordTab } from "./rails";
import { focusOn, runFromSearch } from "./windowKeys";

/**
 * Issue 973, part effort-home (the captain's "durable cards as tabs"): a
 * task with parts gets a Parts tab right after Info, with a list of
 * Overview, one tab per open part (waiting on you first) under a More row
 * past eight, and Closed with a count. Overview gathers every open card of
 * any part under Needs you, with a Next button; a part's tab shows its open
 * cards whole and answers them in place; a part's own part shows one level
 * deep with a link to its own home. Nothing is stored for it.
 *
 * Data: a plan with ten open parts (two hold a card, one of them has a part
 * of its own that holds a third) and one closed part that reported its
 * outcome. Every task is queued on request, since a seeded running task
 * returns to the queue at launch.
 * Completion: the tabs the list draws, the cards the panels draw and the
 * card gone from the tab when it is answered there.
 * Platforms: any. Shared resources: none beyond the app.
 */

const OPEN_PARTS = 10;
const NOTE = "The weekend has a date";
const OUTCOME = "The venue is booked for June.";
const ASK = {
  menu: "Is the lunch menu final?",
  wine: "Which wine goes first?",
  invites: "Who sends the invites?",
};

function seeded(): string {
  const userDataDir = scratchDir("infinitary-task-parts-");
  const db = openDatabase(userDataDir);
  let clock = Date.now() - 120_000;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const seed = (id: string, title: string, parentId?: string, outcome?: string) => {
    clock += 1_000;
    seedTask(tasks, {
      id,
      title,
      intent: { goal: `${title}.`, userWords: `${title}.` },
      startPolicy: "on-request",
      status: outcome ? "completed" : "queued",
      createdAt: clock,
      ...(outcome ? { outcome } : {}),
      ...(parentId ? { parentId } : {}),
    });
  };
  seed("pt-plan", "Plan the wedding weekend");
  for (let i = 1; i <= OPEN_PARTS; i++) seed(`pt-p${i}`, `Part number ${i}`, "pt-plan");
  seed("pt-sub", "Pick the wines", "pt-p2");
  seed("pt-done", "Book the venue", "pt-plan", OUTCOME);
  tasks.close("pt-done", { status: "done", reason: "settled", actor: "host" });
  const cards = new CardStore(db);
  const card = (id: string, taskId: string, title: string, order: number) =>
    cards.upsert({
      id,
      taskId,
      title,
      author: "crewmate",
      priority: 50,
      meta: "crewmate",
      body: `<p>${title}</p>`,
      actions: [
        { id: "yes", label: "Yes", default: true },
        { id: "no", label: "Not yet" },
      ],
      status: "ready",
      createdAt: clock + order,
    });
  // The plan's own note waits on nobody: a Tasks row still opens the plan on its parts.
  cards.upsert({
    id: "pt-note",
    taskId: "pt-plan",
    title: NOTE,
    author: "crewmate",
    priority: 50,
    meta: "crewmate",
    body: `<p>${NOTE}</p>`,
    actions: [],
    status: "ready",
    createdAt: clock,
  });
  card("pt-card-8", "pt-p8", ASK.invites, 1);
  card("pt-card-2", "pt-p2", ASK.menu, 2);
  card("pt-card-sub", "pt-sub", ASK.wine, 3);
  db.close();
  return userDataDir;
}

const partsView = (page: Page) => recordCard(page).locator("[data-task-parts]");
const listTab = (page: Page, id: string) => partsView(page).locator(`[data-parts-tab="${id}"]`);

test("a parent's Parts tab lists its parts, gathers what waits on you and answers a part's card in place", async () => {
  test.setTimeout(240_000);
  const launched = await launchApp({ userDataDir: seeded(), withMockProvider: true });
  try {
    const { app, page } = launched;
    const planKey = (await page.evaluate(() => window.infinitary.tasks.detail("pt-plan"))).key;

    await test.step("a Tasks row of a parent with open parts opens on Parts, placed right after Info, before Activity", async () => {
      await expandDock(page, "now");
      await openGroup(page, "backlog");
      // The Parts tab is drawn by the window, so the record frame stays at rest: no body to wait for.
      await pressRow(page, planKey);
      await expect(recordCard(page)).toHaveAttribute("data-task-record", "pt-plan");
      await expect(recordTab(page, "parts")).toHaveAttribute("aria-selected", "true");
      await expect(recordTab(page, "parts")).toContainText(m.taskTabParts());
      await expect(partsView(page)).toBeVisible();
      const kinds = await recordCard(page)
        .locator("[data-task-tab]")
        .evaluateAll((all) => all.map((tab) => tab.getAttribute("data-task-tab")));
      expect(kinds.slice(0, 3)).toEqual(["info", "parts", "cards"]);
    });

    await test.step("the list: Overview, eight open parts with the waiting ones first, More, Closed counted", async () => {
      await expect(listTab(page, "overview")).toHaveAttribute("aria-selected", "true");
      const shown = partsView(page).locator("[data-parts-tab-key]");
      await expect(shown).toHaveCount(PARTS_TABS_SHOWN);
      const ids = await shown.evaluateAll((all) =>
        all.map((tab) => tab.getAttribute("data-parts-tab")),
      );
      // The two parts holding a card lead, in the order the parts were filed.
      expect(ids.slice(0, 2)).toEqual(["pt-p2", "pt-p8"]);
      await expect(partsView(page).locator("[data-parts-more]")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect(partsView(page).locator("[data-parts-closed-count]")).toHaveText("1");
    });

    await test.step("Overview names every open card, a part's own part's too, and Next steps to the first", async () => {
      await expect(partsView(page).locator("[data-parts-need]")).toHaveCount(3);
      // Tall enough for the whole list, Closed included, in the hero picture.
      await resizeWindow(app, page, { width: 1280, height: 1100 });
      await heroShot(app, page, { region: recordCard(page), name: "parent-parts-tab" });
      await partsView(page).locator("[data-parts-next]").click();
      await expect(partsView(page).locator("[data-part-card]").first()).toBeFocused();
    });

    await test.step("a part's tab shows its card whole and its own part one level deep with a link home", async () => {
      // Next lands on the oldest card, which is the other part's.
      await expect(listTab(page, "pt-p8")).toHaveAttribute("aria-selected", "true");
      await expect(partsView(page).getByText(ASK.invites)).toBeVisible();
      await listTab(page, "pt-p2").click();
      await expect(partsView(page).getByText(ASK.menu)).toBeVisible();
      await expect(partsView(page).getByText(ASK.wine)).toBeVisible();
      await expect(partsView(page).locator("[data-parts-subpart]")).toHaveCount(1);
      // No window command reaches a part's card, so none of its controls names a key.
      await expect(partsView(page).locator("[data-part-card] [data-key-command]")).toHaveCount(0);
    });

    await test.step("a press on the card answers it here, and it leaves the tab", async () => {
      await partsView(page)
        .locator("[data-part-card] button[data-card-action-default]")
        .first()
        .click();
      await expect(partsView(page).getByText(ASK.menu)).toHaveCount(0);
    });

    await test.step("by keys: an arrow moves through the list and Enter shows the tab", async () => {
      await focusOn(listTab(page, "overview"));
      await page.keyboard.press("ArrowDown");
      await expect(partsView(page).locator("[data-parts-tab]:focus")).not.toHaveAttribute(
        "data-parts-tab",
        "overview",
      );
      await page.keyboard.press("Enter");
      await expect(listTab(page, "overview")).toHaveAttribute("aria-selected", "false");
    });

    await test.step("Closed lists the closed part with what it reported", async () => {
      await listTab(page, "closed").click();
      await expect(partsView(page).locator("[data-parts-stand]")).toContainText(OUTCOME);
    });

    await test.step("Show Parts reaches the tab again from Activity", async () => {
      await recordTab(page, "activity").click();
      await expect(partsView(page)).toHaveCount(0);
      await runFromSearch(app, page, "cards.show-parts");
      await expect(recordTab(page, "parts")).toHaveAttribute("aria-selected", "true");
      await expect(partsView(page)).toBeVisible();
    });
  } finally {
    await launched.close();
  }
});
