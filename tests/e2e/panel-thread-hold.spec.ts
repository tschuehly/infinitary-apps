import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchClaudeCrew, signedInAs } from "./claudeCrew";
import {
  CLAUDE_CREW_PROMPT_MARKER,
  CLAUDE_HELD_CARD_MARKER,
  CLAUDE_HELD_REPLY,
  CLAUDE_REFUSED_PROMPT_MARKER,
  MOCK_CLAUDE_HELD_ANSWER,
  MOCK_CLAUDE_HELD_CARD_TITLE,
} from "./crewScripts";
import type { LaunchedApp } from "./launch";
import { SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { panelHeaderButton, shownPanelCard, shownPanelCardBody } from "./panelCards";
import { bindPanelToAnchor } from "./panelThreadFixture";
import { minimizeForLegacyView } from "./stack";

// The approved panel plan preserves a queued reply through a refused account and restart.
test("keeps a panel question through an account hold and restart", async () => {
  test.setTimeout(180_000);
  const homeDir = scratchDir("infinitary-panel-held-home-");
  const mockProvider = await startMockProvider();
  let home: LaunchedApp | undefined;
  try {
    mockProvider.refuseClaude(false);
    home = await launchClaudeCrew({
      homeDir,
      reuseMockProvider: mockProvider,
      prepareHome: signedInAs("account-one"),
    });
    const userDataDir = home.userDataDir;
    const prompt = home.page.getByRole("textbox", { name: "Task prompt" });
    await prompt.fill(
      `${SPAWN_PROMPT_MARKER} chart the reef ${CLAUDE_CREW_PROMPT_MARKER} ${CLAUDE_REFUSED_PROMPT_MARKER} ${CLAUDE_HELD_CARD_MARKER}`,
    );
    await prompt.press("Enter");
    await expect
      .poll(
        async () =>
          (await home?.page.evaluate(() => window.infinitary.cards.list()))?.some(
            (c) => c.title === MOCK_CLAUDE_HELD_CARD_TITLE && !c.awaiting,
          ),
        { timeout: 45_000 },
      )
      .toBe(true);
    const anchor = (await home.page.evaluate(() => window.infinitary.cards.list())).find(
      (c) => c.title === MOCK_CLAUDE_HELD_CARD_TITLE,
    );
    if (!anchor?.taskId || !anchor.lifecycleId)
      throw new Error("The scripted card has no task or lifecycle");
    await home.close();
    bindPanelToAnchor(userDataDir, {
      task: anchor.taskId,
      card: anchor.id,
      lifecycle: anchor.lifecycleId,
    });
    home = await launchClaudeCrew({
      userDataDir,
      homeDir,
      reuseMockProvider: mockProvider,
      prepareHome: signedInAs("account-one"),
    });
    mockProvider.refuseClaude(true);
    await panelHeaderButton(home.page, "reading-list", "open").click();
    let panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const row = shownPanelCardBody(home.page, "reading-list", "reader").getByRole("button", {
      name: "Ask about The Left Hand of Darkness",
    });
    if (!(await row.isVisible()))
      await panel.getByRole("button", { name: "Reading", exact: true }).click();
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await row.click();
    await panel.locator(`[data-card-reply="${anchor.id}"] textarea`).fill(CLAUDE_HELD_REPLY);
    await panel.getByRole("button", { name: "Send 1 note" }).click();
    await expect(
      panel.locator('[data-thread-waiting="account"][data-thread-hold="refused"]'),
    ).toBeVisible({ timeout: 45_000 });
    await home.close();
    home = await launchClaudeCrew({
      userDataDir,
      homeDir,
      reuseMockProvider: mockProvider,
      prepareHome: signedInAs("account-one"),
    });
    await minimizeForLegacyView(home.page, MOCK_CLAUDE_HELD_CARD_TITLE);
    await panelHeaderButton(home.page, "reading-list", "open").click();
    panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Thread", exact: true }).click();
    await expect(
      panel.locator('[data-thread-waiting="account"][data-thread-hold="refused"]'),
    ).toBeVisible({ timeout: 45_000 });
    await home.close();
    mockProvider.refuseClaude(false);
    home = await launchClaudeCrew({
      userDataDir,
      homeDir,
      reuseMockProvider: mockProvider,
      prepareHome: signedInAs("account-two"),
    });
    await expect
      .poll(
        async () =>
          (
            await home?.page.evaluate((id) => window.infinitary.cards.thread(id), anchor.id)
          )?.messages.some((message) => message.text === MOCK_CLAUDE_HELD_ANSWER),
        { timeout: 45_000 },
      )
      .toBe(true);
    await minimizeForLegacyView(home.page, MOCK_CLAUDE_HELD_CARD_TITLE);
    await panelHeaderButton(home.page, "reading-list", "open").click();
    panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Thread", exact: true }).click();
    await expect(panel.getByText(MOCK_CLAUDE_HELD_ANSWER)).toBeVisible({ timeout: 45_000 });
    await expect(panel.locator('[data-thread-waiting="account"]')).toHaveCount(0);
  } finally {
    await home?.close();
    await mockProvider.close();
  }
});
