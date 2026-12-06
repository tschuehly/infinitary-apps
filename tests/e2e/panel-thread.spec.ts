import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import type { Scenario } from "./mockProvider";
import {
  panelCardChrome,
  panelHeaderButton,
  shownPanelCard,
  shownPanelCardBody,
} from "./panelCards";
import { READER_CARD_TITLE, READER_TASK_TITLE, seedPanelThread } from "./panelThreadFixture";
import { heroShot, windowShot } from "./pictures";
import { answering } from "./providerRequest";
import { clickInBody } from "./stack";
import { pressKey } from "./windowKeys";

const answers: Record<string, string> = {
  "Which edition is this?": "This is the paperback.",
  "Is this the complete translation?": "This is the complete translation.",
  "Does the paperback include a foreword?": "The paperback has a foreword.",
};
const answerEachRow: Scenario =
  () =>
  ({ isFirstmate, wantsStream, hasToolResults, latestUserTail }) => {
    const question = Object.keys(answers).find((text) => latestUserTail.includes(text));
    if (!isFirstmate && wantsStream && !hasToolResults && question) {
      return {
        calls: [
          {
            name: "reply",
            args: {
              card_id: "reader-anchor",
              text: answers[question],
              ...answering(latestUserTail),
            },
          },
        ],
      };
    }
    return undefined;
  };

// The approved native panel plan sends a row question once to its confirmed task.
test("connects a reading row to the native thread without losing the panel", async () => {
  const userDataDir = scratchDir("infinitary-panel-thread-");
  seedPanelThread(userDataDir);
  const home = await launchApp({ userDataDir, withMockProvider: true, scenarios: [answerEachRow] });
  try {
    await resizeWindow(home.app, home.page, { width: 1600, height: 900 });
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    await panelHeaderButton(home.page, "reading-list", "open").click();
    await expect(panel.locator("[data-panel-thread-confirm]")).toContainText(READER_TASK_TITLE);
    await expect(panel.locator("[data-panel-thread-confirm]")).toContainText(READER_CARD_TITLE);
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(panel.locator("[data-panel-thread-confirm]")).toHaveCount(0);
    const frame = shownPanelCardBody(home.page, "reading-list", "reader");
    const row = frame.locator('[data-reading-row="book-17"]');
    if (!(await row.isVisible()))
      await panel.getByRole("button", { name: "Reading", exact: true }).click();
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await row.getByRole("button", { name: "Ask about The Left Hand of Darkness" }).click();
    const thread = panel.locator("[data-panel-thread-conversation]");
    await expect(thread).toBeVisible();
    const field = thread.locator('[data-card-reply="reader-anchor"] textarea');
    await field.fill("Which edition is this?");
    if (process.env.INF_PANEL_EVIDENCE) {
      await windowShot(home.page, `${process.env.INF_PANEL_EVIDENCE}/panel-after.png`);
      await heroShot(home.app, home.page, {
        region: panel,
        anchors: [panelCardChrome(home.page).title],
        name: "panel-native-questions",
        dir: process.env.INF_PANEL_EVIDENCE,
      });
    }
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await frame.getByRole("button", { name: "Ask about The Dispossessed" }).click();
    await expect(panel).toContainText(
      m.panelThreadSwitchBlocked({
        first: "The Left Hand of Darkness",
        second: "The Dispossessed",
      }),
    );
    await expect(field).toHaveValue("Which edition is this?");
    await thread.getByRole("button", { name: "Send 1 note" }).click();
    await expect
      .poll(async () => {
        const thread = await home.page.evaluate(() =>
          window.infinitary.cards.thread("reader-anchor"),
        );
        return thread.messages.filter(
          (message) => message.who === "captain" && message.text === "Which edition is this?",
        ).length;
      })
      .toBe(1);
    const messages = await home.page.evaluate(() =>
      window.infinitary.cards.thread("reader-anchor"),
    );
    expect(
      messages.messages.filter(
        (message) => message.who === "captain" && message.text === "Which edition is this?",
      ),
    ).toHaveLength(1);
    expect(
      messages.messages.find((message) => message.text === "Which edition is this?")?.notes?.[0]
        ?.row?.id,
    ).toBe("book-17");
    await expect(thread.getByText(answers["Which edition is this?"])).toBeVisible({
      timeout: 30_000,
    });
    await expect(field).toHaveValue("");
    await expect(thread.getByText(m.cardThreadNoComment(), { exact: true })).toHaveCount(0);
    await frame.getByLabel("Filter").fill("The");
    await clickInBody(frame.getByRole("button", { name: "Reverse", exact: true }));
    await pressKey(frame.getByRole("button", { name: "Ask about The Dispossessed" }), "Enter");
    await field.fill("Is this the complete translation?");
    await field.press("Enter");
    await expect
      .poll(
        async () =>
          (
            await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))
          ).messages.filter((message) => message.text === "Is this the complete translation?")
            .length,
      )
      .toBe(1);
    await expect(thread.getByText(answers["Is this the complete translation?"])).toBeVisible({
      timeout: 30_000,
    });
    await expect(field).toHaveValue("");
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await frame.getByRole("button", { name: "Ask about The Left Hand of Darkness" }).click();
    await field.fill("Does the paperback include a foreword?");
    await thread.getByRole("button", { name: "Send 1 note" }).click();
    await expect
      .poll(
        async () =>
          (
            await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))
          ).messages.filter((message) => message.text === "Does the paperback include a foreword?")
            .length,
      )
      .toBe(1);
    await expect(thread.getByText(answers["Does the paperback include a foreword?"])).toBeVisible({
      timeout: 30_000,
    });
    const final = await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"));
    for (const [questionText, answerText] of Object.entries(answers)) {
      const question = final.messages.find((message) => message.text === questionText);
      const answer = final.messages.find((message) => message.text === answerText);
      expect(answer?.answersMessage).toBe(question?.id);
    }
    expect(
      final.messages
        .filter((message) => message.who === "captain")
        .map((message) => message.notes?.[0]?.row?.id),
    ).toEqual(["book-17", "book-22", "book-17"]);
    expect(
      final.messages.find((message) => message.text === "Which edition is this?")?.notes?.[0]
        ?.panelRowSource,
    ).toEqual({ panel: "reading-list", view: "reader" });
    await expect(frame.getByLabel("Filter")).toHaveValue("The");
    await expect(frame.locator("[data-reading-list]")).toHaveAttribute("data-order", "reversed");
    const firstRowNote = thread
      .locator("[data-panel-row-note]")
      .getByRole("button", { name: "The Left Hand of Darkness", exact: true })
      .first();
    await firstRowNote.click();
    await expect(frame.locator('[data-reading-row="book-17"]')).toBeFocused();
    await frame.getByLabel("Filter").fill("Dispossessed");
    await firstRowNote.click();
    await expect(
      thread.getByRole("status").filter({ hasText: m.cardNoteUnavailable() }),
    ).toBeVisible();
    await expect(panel).toBeVisible();
    await resizeWindow(home.app, home.page, { width: 960, height: 900 });
    await home.page.getByRole("button", { name: "Settings", exact: true }).click();
    await home.page.getByRole("tab", { name: "Appearance", exact: true }).click();
    await home.page.getByRole("radio", { name: "150%", exact: true }).check();
    await home.page.keyboard.press("Escape");
    await frame.getByLabel("Filter").fill("The");
    await clickInBody(frame.getByRole("button", { name: "Reverse", exact: true }));
    const scrollBefore = await frame.locator("body").evaluate((body) => {
      window.scrollTo(0, 400);
      return { top: window.scrollY, max: body.scrollHeight - window.innerHeight };
    });
    expect(scrollBefore.top).toBeGreaterThan(0);
    await panel.getByRole("button", { name: "Thread", exact: true }).click();
    await expect(thread).toBeVisible();
    await expect(frame.getByLabel("Filter")).toBeHidden();
    await panel.getByRole("button", { name: "Reading", exact: true }).click();
    await expect(frame.getByLabel("Filter")).toHaveValue("The");
    await expect(frame.locator("body")).toHaveJSProperty(
      "scrollHeight",
      scrollBefore.max + (await frame.locator("body").evaluate(() => window.innerHeight)),
    );
    expect(await frame.locator("body").evaluate(() => window.scrollY)).toBe(scrollBefore.top);
    await expect(frame.locator("[data-reading-list]")).toHaveAttribute("data-order", "reversed");
    await panel.getByRole("button", { name: "Thread", exact: true }).click();
    await expect(thread).toBeVisible();
  } finally {
    await home.close();
  }
});
