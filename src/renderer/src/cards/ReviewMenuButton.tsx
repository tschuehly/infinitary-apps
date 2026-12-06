import type { CardAction } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { ReviewMenuView } from "@shared/reviewMenu";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../design";
import { Input } from "../design/core/Input";
import { RowMenu, type RowMenuItem } from "../design/core/RowMenu";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A handle as GitHub spells one: letters, digits and single hyphens. */
const HANDLE = /^@?[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

type Props = {
  cardId: string;
  /** The offer this footer shows; the menu reads again when it changes. */
  offerId: string | undefined;
  action: CardAction;
  disabled: boolean;
  keys?: string | undefined;
  keyShortcuts?: string | undefined;
  keyCommand?: string | undefined;
  choice?: number | undefined;
};

/**
 * The merge card's Request review menu (docs/forge.md, "Asking for a review
 * from the merge card"): the crewmate's ranked reviewers with one line on
 * why each, Someone else, and a last item that marks a draft ready and asks
 * the ticked people. Ticks stay put while the captain picks; only the last
 * item sends, and the card stays open.
 */
export function ReviewMenuButton({
  cardId,
  offerId,
  action,
  disabled,
  keys,
  keyShortcuts,
  keyCommand,
  choice,
}: Props) {
  const [view, setView] = useState<ReviewMenuView>();
  const [ticked, setTicked] = useState<string[]>([]);
  const [typed, setTyped] = useState<string[]>([]);
  const [typing, setTyping] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [sending, setSending] = useState(false);
  const [fresh, setFresh] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const typedNow = useRef<string[]>([]);
  typedNow.current = typed;
  const offerNow = useRef(offerId);
  offerNow.current = offerId;

  // Each read belongs to the offer it was made for; a slower, older answer never replaces a newer one.
  const latest = useRef(0);
  const read = useCallback(async () => {
    const mine = ++latest.current;
    // Sending waits for a read that succeeded after this one began.
    setFresh(false);
    try {
      const next = await window.infinitary.cards.reviewMenu(cardId);
      // A read made for another offer of the card never supplies the consent of this one;
      // a refusal names no offer, and shows as the current read's answer.
      if (mine === latest.current && next.refusal !== undefined) setView(next);
      else if (mine === latest.current && next.offerId === offerNow.current) {
        setView(next);
        setFresh(true);
        // Picks follow the refreshed rows: someone no longer listed, or already asked, drops out.
        const open = [
          ...next.items.filter((item) => !item.asked).map((item) => item.login),
          ...typedNow.current,
        ];
        setTicked((now) => now.filter((login) => open.some((entry) => same(entry, login))));
      }
    } catch (caught) {
      if (mine === latest.current)
        setNotice(caught instanceof Error ? caught.message : String(caught));
    }
  }, [cardId]);
  // One selection session per unchanged offer: its ticks and typed handles survive closing the menu
  // (Someone else closes it to show the field). A result belongs to the session that sent it.
  const session = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new offer of the card starts the menu over
  useEffect(() => {
    session.current += 1;
    setSending(false);
    setTyping(false);
    setView(undefined);
    setTicked([]);
    setTyped([]);
    setNotice(undefined);
    void read();
  }, [read, offerId]);
  // Opening reads who can be asked now; the picks stay, and show only where the new rows still allow them.
  const opened = () => {
    setNotice(undefined);
    void read();
  };
  useEffect(() => {
    if (typing) field.current?.focus();
  }, [typing]);

  const toggle = (login: string) =>
    setTicked((now) =>
      now.some((entry) => same(entry, login))
        ? now.filter((entry) => !same(entry, login))
        : [...now, login],
    );

  const buildItems = (): RowMenuItem[] => {
    if (!view) return [{ id: "reading", label: m.mergeReviewReading(), disabled: true }];
    const listed = view.items.map((item) => item.login);
    // A handle typed under Someone else is a pick only while it is not already asked.
    const askedNow = view.items.filter((item) => item.asked).map((item) => item.login);
    const extra = typed.filter(
      (login) =>
        !listed.some((entry) => same(entry, login)) &&
        !askedNow.some((entry) => same(entry, login)),
    );
    const rows: RowMenuItem[] = [];
    rows.push({
      id: "heading",
      label: view.from === "crew" ? m.mergeReviewSuggested() : m.mergeReviewWouldAsk(),
      disabled: true,
      detail: view.items.length === 0 && extra.length === 0 ? m.mergeReviewNoOne() : undefined,
    });
    for (const item of view.items)
      rows.push({
        id: `pick:${item.login}`,
        label: `@${item.login}`,
        detail: item.asked ? m.mergeReviewAsked() : item.why,
        checked: item.asked || ticked.some((entry) => same(entry, item.login)),
        disabled: item.asked,
        onSelect: () => toggle(item.login),
      });
    for (const login of extra)
      rows.push({
        id: `pick:${login}`,
        label: `@${login}`,
        checked: ticked.some((entry) => same(entry, login)),
        onSelect: () => toggle(login),
      });
    rows.push({ separator: true });
    rows.push({
      id: "someone-else",
      label: m.mergeReviewSomeoneElse(),
      onSelect: () => setTyping(true),
    });
    rows.push({ separator: true });
    const chosen = ticked.some((login) =>
      [...view.items.filter((item) => !item.asked).map((item) => item.login), ...extra].some(
        (entry) => same(entry, login),
      ),
    );
    rows.push({
      id: "send",
      label: view.draft ? m.mergeReviewSendDraft() : m.mergeReviewSendReady(),
      disabled: !chosen || sending || disabled || !fresh || view.refusal !== undefined,
      detail: view.refusal ?? (chosen ? undefined : m.mergeReviewPickFirst()),
      onSelect: () => void send(),
    });
    return rows;
  };
  const items = buildItems();

  async function send() {
    const mine = session.current;
    if (!view?.head) return;
    setSending(true);
    setNotice(undefined);
    try {
      const askedNow = view.items.filter((item) => item.asked).map((item) => item.login);
      const shown = [
        ...view.items.filter((item) => !item.asked).map((item) => item.login),
        ...typed.filter((login) => !askedNow.some((entry) => same(entry, login))),
      ];
      const logins = ticked.filter((login) => shown.some((entry) => same(entry, login)));
      const result = await window.infinitary.cards.requestReview({
        cardId,
        logins,
        head: view.head,
        draft: view.draft,
        offerId: view.offerId,
      });
      if (mine !== session.current) return;
      setNotice(result.refusal);
      // People the host now lists as asked leave the picks; the rest stay for another try.
      if (result.requested.length)
        setTicked((now) =>
          now.filter((login) => !result.requested.some((who) => same(who, login))),
        );
      await read();
    } catch (caught) {
      if (mine === session.current)
        setNotice(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (mine === session.current) setSending(false);
    }
  }

  const addTyped = (value: string) => {
    const handle = value.trim();
    if (!HANDLE.test(handle)) return;
    const login = handle.replace(/^@/, "");
    setTyped((now) => (now.some((entry) => same(entry, login)) ? now : [...now, login]));
    setTicked((now) => (now.some((entry) => same(entry, login)) ? now : [...now, login]));
    setTyping(false);
  };

  return (
    <span
      data-card-review-menu=""
      data-card-action-id={action.id}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--space-2)",
      }}
    >
      {typing && (
        <Input
          ref={field}
          mono
          aria-label={m.mergeReviewHandle()}
          // i18n-exempt: the shape of a GitHub handle, the same in every language
          placeholder="@login"
          style={{ width: 160 }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addTyped(event.currentTarget.value);
            } else if (event.key === "Escape") {
              event.stopPropagation();
              setTyping(false);
            }
          }}
          onBlur={(event) => addTyped(event.currentTarget.value)}
        />
      )}
      {(notice ?? view?.refusal) && (
        // A small panel over the row, out of its flow: in the row a notice squeezed Discard and Merge into broken words.
        <span
          role="status"
          style={{
            position: "absolute",
            bottom: "calc(100% + var(--space-1))",
            insetInlineStart: 0,
            zIndex: 5,
            width: "max-content",
            maxWidth: 300,
            padding: "var(--space-1) var(--space-2)",
            borderRadius: "var(--radius-m)",
            border: "1px solid var(--line-1)",
            background: "var(--bg-2)",
            textAlign: "start",
            color: "var(--fg-2)",
            fontSize: 12.5,
          }}
        >
          {notice ?? view?.refusal}
        </span>
      )}
      <RowMenu
        label={m.mergeReviewMenu()}
        word={`${m.mergeReviewMenu()} ▾`}
        items={items}
        keys={keys}
        aria-keyshortcuts={keyShortcuts}
        data-key-command={keyCommand}
        onOpen={opened}
        triggerData={{ "data-card-choice": choice, "data-card-review-trigger": "" }}
      />
    </span>
  );
}
