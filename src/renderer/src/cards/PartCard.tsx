import { type Card, cardPresentation, cardTakesReplies } from "@shared/cards";
import type { Theme } from "@shared/preferences";
import { useCallback, useEffect, useRef, useState } from "react";
import { NoCommandKeys } from "../app/keyHints";
import { listRests } from "../app/stack";
import { entryWorking } from "../app/stage/entryWorking";
import { StackedCard, type StackedCardProps } from "../app/stage/StackedCard";
import { useShellStore } from "../app/store";
import { useCardKind } from "../plugins/host";
import { CardThread, ReplyRow } from "./CardThread";
import type { CollectAnswers } from "./PrototypeBody";
import { useStageRevealed } from "./SurfaceReveal";
import { useSeenReport } from "./useSeenReport";

/**
 * One open card of a part, drawn whole on its parent's Parts tab
 * (docs/task-card-tabs.md, "The Parts tab"): the stack's own card with its
 * body, its buttons and its one reply field, and its thread under it once
 * anyone has written. It is the same card the stack holds, answered through
 * the same store action, so a press here answers it everywhere and a reply
 * lands in the one thread. It is seen as a stage card is (docs/card-authoring.md,
 * "Seen"): its scripts wait until some of it is in sight on a revealed record,
 * and it is seen only once its body then drew. Window commands name the shown card, so none acts
 * on this one and none of its controls names a key.
 */
export function PartCard({
  card,
  theme,
  onPicture,
}: {
  card: Card;
  theme: Theme;
  onPicture: StackedCardProps["onPicture"];
}) {
  const revealed = useStageRevealed();
  const resting = useShellStore((s) => listRests(s));
  // The body that drew: a revision is unseen until its own body draws.
  const [drawnBody, setDrawnBody] = useState<string | null>(null);
  const bodyNow = useRef(card.body);
  bodyNow.current = card.body;
  const onDrawn = useCallback(() => setDrawnBody(bodyNow.current), []);
  const box = useRef<HTMLDivElement>(null);
  const [inSight, setInSight] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || typeof IntersectionObserver !== "function") return;
    const watch = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setInSight(last.isIntersecting);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  // Admits the body's scripts and its drafts, so nothing of it plays or is read unseen.
  const active = revealed && !resting && inSight;
  useSeenReport(card, active && drawnBody === card.body);
  const kind = useCardKind(cardPresentation(card));
  const actOnCard = useShellStore((s) => s.actOnCard);
  const loadThread = useShellStore((s) => s.loadThread);
  const talked = useShellStore((s) => (s.threads[card.id]?.length ?? 0) > 0);
  const firstmateBusy = useShellStore((s) => s.firstmateBusy);
  const crewActivity = useShellStore((s) => s.crewActivity);
  const working = entryWorking(card, firstmateBusy, crewActivity);
  const replyable = cardTakesReplies(card);
  useEffect(() => {
    if (replyable) return loadThread(card.id);
  }, [replyable, loadThread, card.id]);
  // The card's one collect handle: its footer and its reply row read the
  // body's form through it.
  const collectRef = useRef<CollectAnswers | null>(null);
  const collect: CollectAnswers = (focusUnpicked) =>
    collectRef.current?.(focusUnpicked) ??
    Promise.resolve(useShellStore.getState().cardAnswers[card.id]);
  return (
    <NoCommandKeys.Provider value={true}>
      <div
        ref={box}
        data-part-card={card.id}
        // The Next button lands focus here, so a keyboard reader starts at the card.
        tabIndex={-1}
        style={{
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
          overflow: "hidden",
          background: "var(--acrylic-bg)",
          border: "1px solid var(--acrylic-border)",
          borderRadius: "var(--radius-l)",
        }}
      >
        <StackedCard
          card={card}
          active={active}
          onDrawn={onDrawn}
          chrome={kind.chrome}
          theme={theme}
          size="regular"
          corner={false}
          pointAt={replyable}
          threadWorking={working}
          reply={replyable ? <ReplyRow cardId={card.id} collect={collect} /> : undefined}
          collectRef={collectRef}
          collect={collect}
          onAction={(actionId, source, value, collectAnswers, mounted, input) =>
            actOnCard(card.id, actionId, source, value, collectAnswers, mounted, input)
          }
          onPicture={onPicture}
          // Its natural height: the tab scrolls the whole card rather than squeezing its middle.
          style={{ flex: "none", height: "auto", maxHeight: "none", overflowY: "visible" }}
        />
        {replyable && talked && (
          <CardThread
            cardId={card.id}
            card={card}
            working={working}
            style={{
              flex: "none",
              maxHeight: 360,
              borderInlineStart: "none",
              borderBlockStart: "1px solid var(--line-2)",
            }}
          />
        )}
      </div>
    </NoCommandKeys.Provider>
  );
}
