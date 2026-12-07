import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { bodyIn } from "./frames";
import { seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { reportLine, taskLine } from "./rails";
import {
  GITHUB_CHANGE_PROMPT_MARKER,
  githubChange,
  MOCK_GITHUB_CHANGE,
} from "./scenarios/githubChange";
import {
  REVIEWER_CARD_MARKER,
  REVIEWER_CARD_TITLE,
  REVIEWER_NOTES_SEEN,
  REVIEWERS,
  reviewerCard,
} from "./scenarios/reviewerCard";
import { shownCard } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * INA-86 part 1 (the captain: "merge cards ... should have a dropdown as one of
 * the buttons", "not only draft but normal pull request as well"): the merge
 * card of the task's own pull request carries a Request review menu beside
 * Merge. Its last item asks the ticked people, and marks a draft ready first.
 * The host is a local GitHub stand-in reached through the app's real sign-in,
 * forge and git.
 */

const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString().trim();

function seedPushedProject(userDataDir: string, origin: string) {
  const name = "meterlab";
  const bare = join(userDataDir, `${name}.git`);
  git("init", "--bare", "--initial-branch=main", bare);
  const dir = join(userDataDir, name);
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "chore: seed the project");
  git("-C", dir, "remote", "add", "origin", origin);
  git("-C", dir, "config", `url.${bare}.insteadOf`, origin);
  git("-C", dir, "push", "origin", "HEAD:refs/heads/main");
  git("-C", dir, "fetch", "origin");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: `repo-${name}`,
    path: dir,
    name,
    setupKind: "clone",
    origin,
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
    autonomy: false,
    addedAt: 1,
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  return { bare, git: (...args: string[]) => git("-C", bare, ...args) };
}

async function send(page: Page, text: string) {
  const input = promptInput(page);
  await input.click();
  await input.fill(text);
  await input.press("Enter");
}

const menuOf = (page: Page): Locator => page.getByRole("menu", { name: m.mergeReviewMenu() });
const item = (page: Page, name: string): Locator =>
  menuOf(page)
    .getByRole("menuitem", { name })
    .or(menuOf(page).getByRole("menuitemcheckbox", { name }));

/** Opens the menu from its trigger with the keyboard, as a person without a pointer does. */
async function openMenu(card: Locator, page: Page) {
  const trigger = card.locator("[data-card-review-trigger]");
  await pressKey(trigger, "Enter");
  await expect(menuOf(page)).toBeVisible();
}

async function start(draft: boolean, crew = false) {
  const userDataDir = scratchDir("infinitary-review-menu-");
  const project = seedPushedProject(userDataDir, "https://github.com/octo/meterlab.git");
  seedGitHubSignIn(userDataDir);
  const github = await startGitHubStub();
  github.headOf((branch) => project.git("rev-parse", `refs/heads/${branch}`));
  github.onPutIn((sha) => project.git("update-ref", "refs/heads/main", sha));
  github.setCollaborators({ alice: "write", bob: "write", dave: "write", carol: "read" });
  if (!draft) {
    // Alice is already asked on the ready pull request: the menu shows her ticked and dim.
    github.setOpenedReview({ decision: "REVIEW_REQUIRED", requested: [{ login: "alice" }] });
  }
  if (draft) {
    github.setRulesets([
      {
        id: 7,
        name: "main",
        bypass: "never",
        rules: [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }],
      },
    ]);
    github.setOpenedReview({ decision: "REVIEW_REQUIRED", requested: [{ login: "alice" }] });
    github.setOpenedFiles(["src/meter.ts"]);
    github.setCheckFiles({ ".github/CODEOWNERS": "/src/ @alice\n" });
  }
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [crew ? reviewerCard() : githubChange],
    userDataDir,
    env: { ...github.env, ...SHORT_TICK },
  });
  const { page } = launched;
  await send(
    page,
    `${SPAWN_PROMPT_MARKER} meterlab ${crew ? REVIEWER_CARD_MARKER : GITHUB_CHANGE_PROMPT_MARKER}`,
  );
  const card = shownCard(page, crew ? REVIEWER_CARD_TITLE : MOCK_GITHUB_CHANGE.title);
  await expect(card).toBeVisible({ timeout: 45_000 });
  return { launched, page, card, github, project };
}

test("github, draft: the menu asks the ticked people, marks the draft ready first, refuses who cannot approve, and keeps the card open", async () => {
  const { launched, page, card, github } = await start(true);
  try {
    expect(github.pulls()).toMatchObject([{ number: 100, draft: true }]);
    await openMenu(card, page);
    // Who the host would ask is listed, and the last item says it also marks the draft ready.
    // Nobody is ticked on arrival; the person ticks who to ask.
    await expect(item(page, "@alice")).toHaveAttribute("aria-checked", "false");
    const sendItem = menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendDraft() });
    await expect(sendItem).toBeDisabled();
    await regionShot(menuOf(page), test.info().outputPath("evidence", "menu-draft-open.png"));
    // Someone else takes a handle; one who cannot approve is told so and nothing about them is sent.
    await pressKey(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSomeoneElse() }),
      "Enter",
    );
    await card.getByLabel(m.mergeReviewHandle()).fill("carol");
    await card.getByLabel(m.mergeReviewHandle()).press("Enter");
    await openMenu(card, page);
    // Picked alone, the one who cannot approve writes nothing: no ready step, no request.
    await pressKey(menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendDraft() }), "Enter");
    await expect(card.locator("[data-card-review-notice]")).toBeVisible({ timeout: 15_000 });
    expect(github.readied()).toEqual([]);
    expect(github.reviewRequests()).toEqual([]);
    await openMenu(card, page);
    await pressKey(item(page, "@alice"), "Enter");
    await pressKey(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSomeoneElse() }),
      "Enter",
    );
    const field = card.getByLabel(m.mergeReviewHandle());
    await field.fill("bob");
    await field.press("Enter");
    await field.waitFor({ state: "hidden" });
    await openMenu(card, page);
    // The ticks survived closing the menu for the handle field.
    await expect(item(page, "@alice")).toHaveAttribute("aria-checked", "true");
    await expect(item(page, "@bob")).toHaveAttribute("aria-checked", "true");
    await expect(item(page, "@carol")).toHaveAttribute("aria-checked", "true");
    expect(github.readied()).toEqual([]);
    expect(github.reviewRequests()).toEqual([]);
    await regionShot(menuOf(page), test.info().outputPath("evidence", "menu-draft-ticked.png"));
    await pressKey(sendItem, "Enter");
    await expect.poll(() => github.readied(), { timeout: 20_000 }).toEqual([100]);
    // Marking ready already asked the code owner alice, so only bob is new and sent.
    await expect
      .poll(() => github.reviewRequests(), { timeout: 20_000 })
      .toEqual([{ number: 100, reviewers: ["bob"] }]);
    // Carol cannot approve: she is named in the notice and was never asked. The card stays open.
    await expect(card).toContainText("@carol");
    await expect(card).toBeVisible();
    await regionShot(card, test.info().outputPath("evidence", "card-after-request.png"));
    // Everyone listed is asked now: the menu shows them ticked and dim.
    await openMenu(card, page);
    await expect(item(page, "@alice")).toBeDisabled();
    await expect(item(page, "@bob")).toBeDisabled();
  } finally {
    await launched.close();
    await github.close();
  }
});

test("github, ready: a normal pull request only asks, with no ready step; a moved head or a refused read asks no one", async () => {
  const { launched, page, card, github, project } = await start(false);
  try {
    expect(github.pulls()).toMatchObject([{ number: 100 }]);
    await openMenu(card, page);
    // Who is already asked stays listed, ticked and dim, and is never asked again.
    await expect(item(page, "@alice")).toBeDisabled();
    // The author cannot review their own pull request: picked alone, nothing is sent.
    await pressKey(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSomeoneElse() }),
      "Enter",
    );
    await card.getByLabel(m.mergeReviewHandle()).fill("octo-crew");
    await card.getByLabel(m.mergeReviewHandle()).press("Enter");
    await openMenu(card, page);
    await pressKey(menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() }), "Enter");
    await expect(card.locator("[data-card-review-notice]")).toBeVisible({ timeout: 15_000 });
    expect(github.reviewRequests()).toEqual([]);
    await openMenu(card, page);
    await pressKey(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSomeoneElse() }),
      "Enter",
    );
    await card.getByLabel(m.mergeReviewHandle()).fill("dave");
    await card.getByLabel(m.mergeReviewHandle()).press("Enter");
    await openMenu(card, page);
    await expect(item(page, "@dave")).toHaveAttribute("aria-checked", "true");
    // The last item reads Request review, never Mark ready.
    const sendItem = menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() });
    await expect(sendItem).toBeEnabled();
    // The host's pull request moves to a new head after the menu showed: the press asks no one.
    await page.keyboard.press("Escape");
    const branch = github.pulls()[0]?.branch ?? "";
    const wasHead = project.git("rev-parse", `refs/heads/${branch}`);
    const tree = project.git("rev-parse", `${wasHead}^{tree}`);
    const moved = project.git("commit-tree", tree, "-p", wasHead, "-m", "chore: moved on");
    project.git("update-ref", `refs/heads/${branch}`, moved);
    await openMenu(card, page);
    // A fresh read shows the menu for a head the card is behind: sending is refused, nothing is written.
    await expect(card).toContainText(m.mergeReviewCardOld());
    await expect(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() }),
    ).toBeDisabled();
    expect(github.reviewRequests()).toEqual([]);
    expect(github.readied()).toEqual([]);
    await page.keyboard.press("Escape");
    // The branch returns to the offered version: the menu recovers and the press works.
    project.git("update-ref", `refs/heads/${branch}`, wasHead);
    await openMenu(card, page);
    await expect(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() }),
    ).toBeEnabled({
      timeout: 15_000,
    });
    await regionShot(menuOf(page), test.info().outputPath("evidence", "menu-ready-open.png"));
    await pressKey(menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() }), "Enter");
    await expect
      .poll(() => github.reviewRequests(), { timeout: 20_000 })
      .toEqual([{ number: 100, reviewers: ["dave"] }]);
    expect(github.readied()).toEqual([]);
    await expect(card).toBeVisible();
    // The strip now names both people the approval waits on.
    await expect(
      bodyIn(card.locator("[data-card-facts]")).locator('[data-fact="approval"]'),
    ).toContainText(["alice", "dave"].map((login) => `@${login}`).join(", "), { timeout: 20_000 });
  } finally {
    await launched.close();
    await github.close();
  }
});

test("github: the open menu in both themes, for the release note", async () => {
  const { launched, page, card, github } = await start(true);
  try {
    await openMenu(card, page);
    await heroShot(launched.app, page, {
      region: card,
      anchors: [menuOf(page)],
      name: "merge-card-request-review",
      dir: test.info().outputPath("hero"),
      ready: async () => {
        if (!(await menuOf(page).isVisible())) await openMenu(card, page);
      },
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

test("github, crew reviewers: the menu lists only people who can approve, each with why; one press asks once; the strip names who waits", async () => {
  const { launched, page, card, github } = await start(true, true);
  try {
    // show_merge_card told the crewmate who the menu left out, and why.
    await expect(reportLine(page, "METE-1").filter({ hasText: REVIEWER_NOTES_SEEN })).toBeVisible({
      timeout: 30_000,
    });
    await openMenu(card, page);
    // The crewmate ranked four people; the author and who cannot approve never reach the menu.
    await expect(item(page, "@bob")).toBeVisible();
    await expect(item(page, "@dave")).toBeVisible();
    await expect(menuOf(page)).toContainText(REVIEWERS[0]?.why ?? "");
    await expect(menuOf(page)).toContainText(REVIEWERS[3]?.why ?? "");
    await expect(menuOf(page).getByText("@octo-crew")).toHaveCount(0);
    await expect(menuOf(page).getByText("@carol")).toHaveCount(0);
    await regionShot(menuOf(page), test.info().outputPath("evidence", "menu-crew-reviewers.png"));
    // A handle GitHub does not spell is not added.
    await pressKey(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSomeoneElse() }),
      "Enter",
    );
    await card.getByLabel(m.mergeReviewHandle()).fill("not a handle!");
    await card.getByLabel(m.mergeReviewHandle()).press("Enter");
    // The field stays open on it; closing it adds nobody.
    await expect(card.getByLabel(m.mergeReviewHandle())).toBeVisible();
    await card.getByLabel(m.mergeReviewHandle()).press("Escape");
    await openMenu(card, page);
    await expect(menuOf(page).getByText("not a handle")).toHaveCount(0);
    await pressKey(item(page, "@bob"), "Enter");
    await expect(item(page, "@bob")).toHaveAttribute("aria-checked", "true");
    // The host answers slowly. Its request has arrived but not been answered when the menu is
    // reopened: the send row is disabled while the first send is in flight, so no second press can
    // be made from the keyboard (a disabled row takes no focus).
    github.delayAsking(2500);
    await pressKey(menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendDraft() }), "Enter");
    await expect.poll(() => github.reviewRequests().length, { timeout: 20_000 }).toBe(1);
    await openMenu(card, page);
    const again = menuOf(page)
      .getByRole("menuitem", { name: m.mergeReviewSendDraft() })
      .or(menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() }));
    await expect(again).toBeDisabled();
    // Once answered, both people asked are ticked and dim, and nothing new is left to send.
    await expect(item(page, "@bob")).toBeDisabled({ timeout: 20_000 });
    await expect(
      menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendReady() }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect.poll(() => github.askedOn(100), { timeout: 20_000 }).toEqual(["bob"]);
    expect(github.reviewRequests()).toEqual([{ number: 100, reviewers: ["bob"] }]);
    expect(github.readied()).toEqual([100]);
    // The card's strip now names who the approval waits on.
    await expect(
      bodyIn(card.locator("[data-card-facts]")).locator('[data-fact="approval"]'),
    ).toContainText(["alice", "bob"].map((login) => `@${login}`).join(", "), { timeout: 20_000 });
    // The task's activity line says whom the press asked.
    await expect(taskLine(page, "METE-1", "note").filter({ hasText: "@bob" })).toBeVisible({
      timeout: 20_000,
    });
    await regionShot(card, test.info().outputPath("evidence", "card-crew-after-request.png"));
  } finally {
    await launched.close();
    await github.close();
  }
});

test("github, in flight: a pull request that moves while the press checks people is written to nobody", async () => {
  const { launched, page, card, github, project } = await start(true, true);
  try {
    await openMenu(card, page);
    await pressKey(item(page, "@bob"), "Enter");
    github.delayPermissionReads(3000);
    const permissionReads = () =>
      github.requests().filter((line) => /\/collaborators\/[^/]+\/permission$/.test(line)).length;
    const before = permissionReads();
    const answeredBefore = github.permissionAnswers();
    await pressKey(menuOf(page).getByRole("menuitem", { name: m.mergeReviewSendDraft() }), "Enter");
    // The press is now waiting on the host's answer about who may approve: the branch moves on.
    await expect.poll(permissionReads, { timeout: 15_000 }).toBeGreaterThan(before);
    const branch = github.pulls()[0]?.branch ?? "";
    const was = project.git("rev-parse", `refs/heads/${branch}`);
    const tree = project.git("rev-parse", `${was}^{tree}`);
    project.git(
      "update-ref",
      `refs/heads/${branch}`,
      project.git("commit-tree", tree, "-p", was, "-m", "chore: moved on"),
    );
    await expect(card.locator("[data-card-review-notice]")).toContainText(m.mergeReviewCardOld(), {
      timeout: 30_000,
    });
    console.log(
      "DBGN",
      await card.locator("[data-card-review-notice]").innerText(),
      JSON.stringify(github.requests().slice(-8)),
    );
    // The press goes on once the host answers who may approve; wait until it has no more to ask.
    await expect
      .poll(() => github.permissionAnswers(), { timeout: 20_000 })
      .toBeGreaterThan(answeredBefore);
    let seen = -1;
    await expect
      .poll(
        () => {
          const now = github.requests().length;
          const unchanged = now === seen;
          seen = now;
          return unchanged;
        },
        { intervals: [1500], timeout: 20_000 },
      )
      .toBe(true);
    console.log("DBGF", JSON.stringify(github.requests().slice(-9)));
    expect(github.readied()).toEqual([]);
    expect(github.reviewRequests()).toEqual([]);
  } finally {
    await launched.close();
    await github.close();
  }
});
