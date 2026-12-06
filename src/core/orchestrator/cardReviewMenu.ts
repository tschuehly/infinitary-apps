import { mergeEffectOf, onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { isReviewMenu, type RequestReviewResult, type ReviewMenuView } from "@shared/reviewMenu";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { MergeCardActions } from "./mergeCardActions";
import { holdsMerge } from "./settleCardFacts";

/**
 * The window's two calls for a merge card's Request review menu
 * (docs/forge.md, "Asking for a review from the merge card"): what it lists
 * and the captain's press on its last item. `CardActions` composes it.
 */
export class CardReviewMenu {
  private readonly sending = new Set<string>();

  constructor(
    private readonly core: CrewCore,
    private readonly merges: MergeCardActions,
  ) {}

  /**
   * The open merge card a press is for, with its pull request's number: a
   * card the app drew the menu on, still ready and still the task's current
   * change. Else the words the window shows.
   */
  private cardOf(cardId: string): { taskId: string; number: number } | { refusal: string } {
    const card = this.core.cards.shown(cardId);
    const menu = card?.actions.find(isReviewMenu);
    const number = menu?.effect?.kind === "host" ? Number(menu.effect.arg) : Number.NaN;
    const associated = card?.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    const merge = card?.actions.map(mergeEffectOf).find(Boolean);
    // The menu is only ever the host's, on the merge offer of the task's own current pull request.
    if (
      !card?.taskId ||
      card.author !== "crewmate" ||
      !merge ||
      merge.review ||
      associated?.delivery?.prNumber !== number ||
      !onStage(card) ||
      card.status !== "ready" ||
      !Number.isInteger(number) ||
      !associated ||
      TaskService.isClosed(associated) ||
      !this.core.options.reviewMenu
    )
      return { refusal: m.mergeReviewCardOld() };
    // A card behind its pull request names an older version: the menu returns
    // once the card is shown again, as Merge does.
    if (holdsMerge(this.merges.mergeBehind(card, associated)))
      return { refusal: m.mergeReviewCardOld() };
    return { taskId: card.taskId, number };
  }

  async view(cardId: string): Promise<ReviewMenuView> {
    const found = this.cardOf(cardId);
    const gone = (refusal: string): ReviewMenuView => ({
      draft: false,
      from: "host",
      items: [],
      refusal,
    });
    if ("refusal" in found) return gone(found.refusal);
    return (
      (await this.core.options.reviewMenu?.view(found.taskId, found.number)) ??
      gone(m.mergeReviewCardOld())
    );
  }

  /** Marks the draft ready and asks the picked people, once; the card stays up and its strip reads the new fact. */
  async request(cardId: string, logins: readonly string[]): Promise<RequestReviewResult> {
    const found = this.cardOf(cardId);
    if ("refusal" in found) return { requested: [], refusal: found.refusal };
    // One press at a time per task: a second press while one is on the host would ask twice.
    if (this.sending.has(found.taskId)) return { requested: [], refusal: m.mergeReviewBusy() };
    this.sending.add(found.taskId);
    try {
      const result = (await this.core.options.reviewMenu?.request(
        found.taskId,
        found.number,
        logins,
        () => !("refusal" in this.cardOf(cardId)),
      )) ?? { requested: [], refusal: m.mergeReviewCardOld() };
      this.core.cards.refreshSettleFacts([found.taskId]);
      return result;
    } finally {
      this.sending.delete(found.taskId);
    }
  }
}
