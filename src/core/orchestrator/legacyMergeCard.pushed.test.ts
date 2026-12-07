/**
 * Legacy authored merge cards (cards emitted without a saved story) when a
 * newer commit is pushed past the offered head (INA-51, INF-4031):
 * - Merge is taken off the card with the pushed-behind banner and the author
 *   is woken once.
 * - Clicking Merge (after redraw or in a pre-redraw race) is refused before
 *   recording mergeClick, minting a standing mergeAuthorization, or sending a
 *   merge request.
 * - Revising the card at the pushed head restores Merge for the newer head and
 *   still rejects the earlier stale offerId.
 * - Sibling legacy paths - a Firstmate merge card without a saved story and
 *   enabling autonomy while a legacy card is behind - refuse to approve or
 *   dispatch a stale merge.
 */

import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { type Card, MERGE_HELD_MARK, mergeEffectOf } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  completionBody,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { MergeAuthorization } from "../storage/taskRecords";
import { seedProject } from "../workspace/seedProject";
import { CardChoiceUnavailableError } from "./cardActions";

fakeCrewTimersEachTest();

const HEAD_A = "5ca2d466ee21f9733827383f23df81f3874e0d10";
const HEAD_B = "732a709e5b1c48d2a9f03e6c7d1b84a2f5e90c13";

const merges = (card: Card | undefined) =>
  (card?.actions ?? []).filter((action) => mergeEffectOf(action) !== undefined);

const heard = (crewmate: ReturnType<typeof fakeCrewmate>) =>
  [...crewmate.promptCalls, ...crewmate.steer.mock.calls.map((call) => String(call[0]))].join("\n");

async function legacyDirectPr() {
  const crewmate = fakeCrewmate();
  let currentHead = HEAD_A;
  const mergePullRequest = vi.fn(async () => ({
    ok: true as const,
    text: "Merged #58 on GitHub.",
    receipt: { head: currentHead },
  }));
  const at = setup(crewmate, {
    checkCi: async (taskId) => {
      seedDelivery(at.tasks, taskId, { prNumber: 58, headSha: currentHead, ci: "green" });
      // Yield a microtask so any mergeFellBehind microtask queued by
      // refreshSettleFacts runs while pendingCiGate is still in flight.
      await Promise.resolve();
      return "green";
    },
    mergePullRequest,
  });
  const repo = seedProject(at.db, {
    id: "repo-meter",
    name: "meter",
    path: scratchDir("infinitary-legacy-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "direct-pr",
    autonomy: false,
  });
  const { taskId } = await at.supervisor.intake.commission({
    title: "Keep the meter on time",
    intent: intentOf("keep the meter on time"),
    repoId: repo.id,
    shape: { rigor_ask: "quick", autonomy_ask: false },
  });
  await tick();
  seedDelivery(at.tasks, taskId, {
    prNumber: 58,
    prUrl: "https://github.com/octo/meter/pull/58",
    headSha: HEAD_A,
    ci: "green",
  });
  await tick();

  const emitLegacy = async (summary: string) => {
    await at.specs[0]?.onCard?.({
      id: "merge-meter",
      title: "The meter reads on time",
      body: completionBody(`<p>${summary}</p>`),
      actions: [{ id: "merge-pr", label: "Merge PR", default: true, effect: SETTLE_MERGE }],
      requiredActions: [],
    });
    crewmate.finishPrompt();
    await tick();
    return at.cards().find((entry) => entry.title === "The meter reads on time") as Card;
  };

  return {
    ...at,
    crewmate,
    taskId,
    mergePullRequest,
    setHead: (head: string) => {
      currentHead = head;
    },
    emitLegacy,
  };
}

describe("legacy authored merge cards behind a pushed head (INA-51)", () => {
  it("holds Merge, wakes the author once, and refuses stale clicks before recording approval", async () => {
    const at = await legacyDirectPr();
    const shown = await at.emitLegacy("The meter reads on time at the first commit.");
    expect(merges(shown)).toHaveLength(1);
    expect(at.tasks.get(at.taskId)?.delivery?.presentation).toBeUndefined();
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      cardId: shown.id,
      offerId: shown.offerId,
      headSha: HEAD_A,
      prNumber: 58,
    });

    seedDelivery(at.tasks, at.taskId, { headSha: HEAD_B, prNumber: 58, ci: "green" });
    await tick();

    const held = at.cards().find((entry) => entry.id === shown.id);
    expect(merges(held)).toEqual([]);
    expect(held?.body).toContain(MERGE_HELD_MARK);
    expect(held?.body).toContain(m.mergeHeldPushed());
    expect(held?.actions.map((action) => action.id)).toContain(DECLINE_ACTION_ID);
    expect(heard(at.crewmate)).toContain(
      `Your merge card ${shown.id} shows ${HEAD_A.slice(0, 7)}, and the pull request is at ${HEAD_B.slice(0, 7)} now.`,
    );

    // Another delivery change at the same pushed head does not wake the author twice.
    seedDelivery(at.tasks, at.taskId, { ci: "pending" });
    await tick();
    expect(heard(at.crewmate).split("Your merge card").length - 1).toBe(1);

    const mergeActionId = merges(shown)[0]?.id ?? "merge";
    expect(() =>
      at.supervisor.cardActions.act(shown.id, mergeActionId, "chrome", undefined, {
        id: "stale-click-after-hold",
        lifecycleId: shown.lifecycleId,
        offerId: shown.offerId,
      }),
    ).toThrow(
      `A newer version, ${HEAD_B.slice(0, 7)}, was pushed after this card went up, so I did not merge. The card now shows it.`,
    );
    await tick();
    expect(at.cardStore.chosenAction(shown.id)).toBeUndefined();
    expect(at.tasks.get(at.taskId)?.delivery?.mergeClick).toBeUndefined();
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toBeUndefined();
    expect(at.mergePullRequest).not.toHaveBeenCalled();
  });

  it("refuses a pre-redraw race click before recording mergeClick or mergeAuthorization", async () => {
    const at = await legacyDirectPr();
    const shown = await at.emitLegacy("The meter reads on time at the first commit.");
    const mergeActionId = merges(shown)[0]?.id ?? "merge";

    // Advance delivery head while suppressing the card-refresh pass to exercise the race.
    const refresh = vi
      .spyOn(at.supervisor.cards, "refreshSettleFacts")
      .mockImplementation(() => {});
    seedDelivery(at.tasks, at.taskId, { headSha: HEAD_B, prNumber: 58, ci: "green" });
    refresh.mockRestore();

    expect(merges(at.cards().find((entry) => entry.id === shown.id))).toHaveLength(1);
    expect(() =>
      at.supervisor.cardActions.act(shown.id, mergeActionId, "chrome", undefined, {
        id: "stale-race-click",
        lifecycleId: shown.lifecycleId,
        offerId: shown.offerId,
      }),
    ).toThrow(CardChoiceUnavailableError);
    await tick();

    const after = at.cards().find((entry) => entry.id === shown.id);
    expect(merges(after)).toEqual([]);
    expect(after?.body).toContain(m.mergeHeldPushed());
    expect(at.cardStore.chosenAction(shown.id)).toBeUndefined();
    expect(at.tasks.get(at.taskId)?.delivery?.mergeClick).toBeUndefined();
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toBeUndefined();
    expect(at.mergePullRequest).not.toHaveBeenCalled();
  });

  it("restores Merge on revision at the pushed head and rejects the earlier stale offerId", async () => {
    const at = await legacyDirectPr();
    const original = await at.emitLegacy("The meter reads on time at commit A.");
    const originalOfferId = original.offerId;
    const originalActionId = merges(original)[0]?.id ?? "merge";

    at.setHead(HEAD_B);
    seedDelivery(at.tasks, at.taskId, { headSha: HEAD_B, prNumber: 58, ci: "green" });
    await tick();
    expect(merges(at.cards().find((entry) => entry.id === original.id))).toEqual([]);

    const revised = await at.emitLegacy("The meter reads on time at commit B.");
    expect(revised.id).toBe(original.id);
    expect(revised.offerId).not.toBe(originalOfferId);
    expect(revised.body).not.toContain(MERGE_HELD_MARK);
    expect(merges(revised)).toHaveLength(1);

    // Submitting the earlier offerId from commit A is still refused.
    expect(() =>
      at.supervisor.cardActions.act(revised.id, originalActionId, "chrome", undefined, {
        id: "stale-offer-id",
        lifecycleId: revised.lifecycleId,
        offerId: originalOfferId,
      }),
    ).toThrow(CardChoiceUnavailableError);
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toBeUndefined();
    expect(at.mergePullRequest).not.toHaveBeenCalled();

    // Clicking Merge on the revised offer approves and merges commit B.
    const revisedActionId = merges(revised)[0]?.id ?? "merge";
    at.supervisor.cardActions.act(revised.id, revisedActionId, "chrome", undefined, {
      id: "fresh-offer-click",
      lifecycleId: revised.lifecycleId,
      offerId: revised.offerId,
    });
    await vi.waitFor(() => expect(at.mergePullRequest).toHaveBeenCalledTimes(1));
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toMatchObject({
      approvedHead: HEAD_B,
    });
  });

  it("holds Merge and refuses stale clicks on a legacy Firstmate merge card without unguarded merge", async () => {
    const at = await legacyDirectPr();
    at.crewmate.finishPrompt();
    await tick();

    const cardId = at.supervisor.addFirstmateCard({
      taskId: at.taskId,
      title: "Merge the meter fix",
      body: "<p>Checks passed at the first commit.</p>",
      requiredActions: [],
      actions: [
        { id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE },
        { id: "wait", label: "Wait" },
      ],
    });
    await tick();
    expect(merges(at.cards().find((entry) => entry.id === cardId))).toHaveLength(1);

    // First verify a pre-refresh race click refuses without dispatching an unguarded merge.
    const refresh = vi
      .spyOn(at.supervisor.cards, "refreshSettleFacts")
      .mockImplementation(() => {});
    seedDelivery(at.tasks, at.taskId, { headSha: HEAD_B, prNumber: 58, ci: "green" });
    refresh.mockRestore();

    expect(() => at.supervisor.cardActions.act(cardId, "merge")).toThrow(
      `A newer version, ${HEAD_B.slice(0, 7)}, was pushed after this card went up, so I did not merge. The card now shows it.`,
    );
    await tick();

    const held = at.cards().find((entry) => entry.id === cardId);
    expect(merges(held)).toEqual([]);
    expect(held?.body).toContain(m.mergeHeldPushed());
    expect(at.ops.join("\n")).toContain(`Your merge card ${cardId}`);
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toBeUndefined();
    expect(at.mergePullRequest).not.toHaveBeenCalled();
  });

  it("does not approve a stale legacy merge card when autonomy turns on during a pre-refresh race", async () => {
    const at = await legacyDirectPr();
    await at.emitLegacy("The meter reads on time at commit A.");

    const refresh = vi
      .spyOn(at.supervisor.cards, "refreshSettleFacts")
      .mockImplementation(() => {});
    seedDelivery(at.tasks, at.taskId, { headSha: HEAD_B, prNumber: 58, ci: "green" });
    refresh.mockRestore();

    vi.spyOn(at.supervisor.facts, "taskAutonomy").mockReturnValue(true);
    const taken = at.supervisor.crewmateCards.mergeOpenCards(at.taskId);
    await tick();

    expect(taken).toEqual([]);
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toBeUndefined();
    expect(at.mergePullRequest).not.toHaveBeenCalled();
  });

  it("does not emit a spurious merge-card-behind wake when emit_card updates the card to the newly read head", async () => {
    const at = await legacyDirectPr();
    const shown = await at.emitLegacy("The meter reads on time at commit A.");
    expect(heard(at.crewmate)).not.toContain(`Your merge card ${shown.id}`);

    // The crewmate starts a follow-up turn after pushing HEAD_B and immediately
    // calls emit_card to revise the legacy card before any external watch tick.
    await at.supervisor.steer.steerCrewmate(at.taskId, "revise for commit B");
    await tick();
    at.setHead(HEAD_B);
    const revised = await at.emitLegacy("The meter reads on time at commit B.");
    await tick();

    expect(revised.id).toBe(shown.id);
    expect(revised.body).not.toContain(MERGE_HELD_MARK);
    expect(merges(revised)).toHaveLength(1);
    expect(heard(at.crewmate)).not.toContain(`Your merge card ${shown.id}`);
  });

  it("skips waking while a standing approval covers the newer head, and wakes once if that approval is revoked", async () => {
    const at = await legacyDirectPr();
    const shown = await at.emitLegacy("The meter reads on time at commit A.");

    const standing: MergeAuthorization = {
      version: 1,
      id: "auth-head-b",
      generation: 1,
      issuer: "captain",
      at: Date.now(),
      card: {
        id: "other-card",
        lifecycleId: "other-lifecycle",
        offerId: "other-offer",
        actionId: "merge",
        interactionId: "gesture-head-b",
      },
      target: {
        repoId: "repo-meter",
        host: "github.com",
        owner: "octo",
        name: "meter",
        prNumber: 58,
        branch: "inf/meter",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: HEAD_B,
      lineage: [],
      proceedWithOpen: false,
      status: "standing",
    };
    seedDelivery(at.tasks, at.taskId, {
      headSha: HEAD_B,
      prNumber: 58,
      ci: "pending",
      mergeAuthorization: standing,
    });
    await tick();

    // Merge is still taken off the stale card, but no wake interrupts the kept merge.
    const held = at.cards().find((entry) => entry.id === shown.id);
    expect(merges(held)).toEqual([]);
    expect(held?.body).toContain(MERGE_HELD_MARK);
    expect(heard(at.crewmate)).not.toContain(`Your merge card ${shown.id}`);

    // Once the standing approval is revoked at the same head, the skipped reading retries once.
    seedDelivery(at.tasks, at.taskId, {
      mergeAuthorization: { ...standing, status: "revoked", endedAt: Date.now() },
    });
    await tick();

    expect(heard(at.crewmate)).toContain(
      `Your merge card ${shown.id} shows ${HEAD_A.slice(0, 7)}, and the pull request is at ${HEAD_B.slice(0, 7)} now.`,
    );
    seedDelivery(at.tasks, at.taskId, { ci: "green" });
    await tick();
    expect(heard(at.crewmate).split("Your merge card").length - 1).toBe(1);
  });
});
