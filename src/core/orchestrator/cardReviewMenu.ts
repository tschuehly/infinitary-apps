import { onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import {
  REQUEST_REVIEW_OP,
  type RequestReviewResult,
  type ReviewMenuView,
} from "@shared/reviewMenu";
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
    const menu = card?.actions.find(
      (action) => action.effect?.kind === "host" && action.effect.op === REQUEST_REVIEW_OP,
    );
    const number = menu?.effect?.kind === "host" ? Number(menu.effect.arg) : Number.NaN;
    const associated = card?.taskId ? this.core.options.tasks.get(card.taskId) : undefined;
    if (
      !card?.taskId ||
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
    const result = (await this.core.options.reviewMenu?.request(
      found.taskId,
      found.number,
      logins,
    )) ?? { requested: [], refusal: m.mergeReviewCardOld() };
    if (result.requested.length) this.core.cards.refreshSettleFacts([found.taskId]);
    return result;
  }
}
