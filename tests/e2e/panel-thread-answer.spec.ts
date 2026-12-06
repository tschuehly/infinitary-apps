import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import type { Scenario } from "./mockProvider";
import { panelHeaderButton, shownPanelCard, shownPanelCardBody } from "./panelCards";
import { seedPanelThread } from "./panelThreadFixture";
import { answering } from "./providerRequest";

const answerReading: Scenario =
  () =>
  ({ isFirstmate, wantsStream, hasToolResults, latestUserTail }) => {
    if (
      !isFirstmate &&
      wantsStream &&
      !hasToolResults &&
      latestUserTail.includes("Which edition is this?")
    ) {
      return {
        threadHeld: [
          {
            name: "reply",
            args: {
              card_id: "reader-anchor",
              text: "It is the paperback edition.",
              ...answering(latestUserTail),
            },
          },
        ],
      };
    }
    return undefined;
  };

// The approved panel plan delivers a row question to its task and correlates the answer.
test("delivers a row question to its recipient and shows its linked answer", async () => {
  const userDataDir = scratchDir("infinitary-panel-answer-");
  seedPanelThread(userDataDir);
  const home = await launchApp({ userDataDir, withMockProvider: true, scenarios: [answerReading] });
  try {
    await panelHeaderButton(home.page, "reading-list", "open").click();
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const frame = shownPanelCardBody(home.page, "reading-list", "reader");
    const row = frame.getByRole("button", { name: "Ask about The Left Hand of Darkness" });
    if (!(await row.isVisible()))
      await panel.getByRole("button", { name: "Reading", exact: true }).click();
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await row.click();
    await panel
      .locator('[data-card-reply="reader-anchor"] textarea')
      .fill("Which edition is this?");
    await panel.getByRole("button", { name: "Send 1 note" }).click();
    await expect(panel.getByText("Queued", { exact: true })).toBeVisible({ timeout: 30_000 });
    home.mockProvider?.releaseThreadAnswer();
    await expect(panel.getByText("It is the paperback edition.")).toBeVisible({ timeout: 30_000 });
    const thread = await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"));
    const question = thread.messages.find((message) => message.text === "Which edition is this?");
    const answer = thread.messages.find(
      (message) => message.text === "It is the paperback edition.",
    );
    expect(question?.notes?.[0]?.row?.id).toBe("book-17");
    expect(answer?.answersMessage).toBe(question?.id);
  } finally {
    await home.close();
  }
});
