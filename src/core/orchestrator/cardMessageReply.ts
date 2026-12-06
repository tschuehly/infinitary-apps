import type { Card, CardMessageWho } from "@shared/cards";
import type { CardServiceHost } from "./cardStackTypes";
import type { MessageFacts } from "./cardThreads";

/** An author's answer also appears on the task that owns the card. */
export function recordCardAuthorReply(
  host: CardServiceHost,
  who: CardMessageWho,
  cardId: string,
  about: Card | undefined,
  text: string,
  contributor: MessageFacts["contributor"],
): void {
  if ((who !== "crewmate" && who !== "firstmate") || !about) return;
  const task = about.taskId
    ? host.tasks.get(about.taskId)
    : (host.tasks.capture.openCardTaskFor(cardId) ?? host.tasks.capture.taskForCard(cardId));
  if (!task) return;
  host.tasks.turns.recordReply(task.id, {
    cardId,
    title: about.title,
    text,
    actor: who,
    ...(contributor
      ? {
          contributor: {
            ...(contributor.taskId ? { taskId: contributor.taskId } : {}),
            label: contributor.label,
          },
        }
      : {}),
  });
}
