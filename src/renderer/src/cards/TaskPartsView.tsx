import { type Card, onStage } from "@shared/cards";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { partWordOf } from "@shared/recordAttention";
import {
  isClosedPart,
  needsYouOf,
  nextNeed,
  type PartNeed,
  partsLayoutOf,
  reportedOf,
  standsLineOf,
  workingPartsOf,
} from "@shared/taskParts";
import { taskStatusOf } from "@shared/taskPresentation";
import type { TaskDetail, TaskView } from "@shared/tasks";
import {
  type ComponentProps,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useShellStore } from "../app/store";
import { TaskStatusMark } from "../design/core/TaskStatusMark";
import { openTaskFromKey } from "../plugins/point/openTask";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { PartCard } from "./PartCard";
import type { HtmlCardBody } from "./PrototypeBody";
import "./taskParts.css";

type OnPicture = ComponentProps<typeof HtmlCardBody>["onPicture"];
type Theme = Parameters<typeof PartCard>[0]["theme"];

const OVERVIEW = "overview";
const CLOSED = "closed";

/** Which tab of each parent's Parts view is picked, kept while the record is away and back. */
const pickedTabs = new Map<string, string>();

/**
 * The open cards the stack holds, as the stack counts them: on the stage and
 * not put aside (`visibleCards`), still waiting for an answer.
 */
const isOpenCard = (card: Card): boolean =>
  card.status === "ready" && !card.ended && onStage(card) && !card.minimized;

/** The detail reads of these tasks, each live; a task not read yet is absent. */
function useTaskDetails(ids: readonly string[]): ReadonlyMap<string, TaskDetail> {
  const [details, setDetails] = useState<ReadonlyMap<string, TaskDetail>>(new Map());
  const wanted = ids.join(" ");
  useEffect(() => {
    const read = wanted === "" ? [] : wanted.split(" ");
    const stops = read.map((id) =>
      appReadExecutor().subscribe(
        "tasks.detail",
        { id },
        {
          onValue: (value) => setDetails((now) => new Map(now).set(id, value as TaskDetail)),
          onError: () => {},
        },
      ),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [wanted]);
  return details;
}

/** A part's mark, title, key and word on one row. */
function PartLine({ part }: { part: TaskView }) {
  const key = part.key || part.id;
  return (
    <>
      <TaskStatusMark reading={taskStatusOf(part)} nativeTitle={false} />
      <span className="title">{part.title}</span>
      <span className="key">{key}</span>
      <span className="word">{partWordOf(part)}</span>
    </>
  );
}

/**
 * A parent's Parts tab (docs/task-card-tabs.md, "The Parts tab"; MASP-2's
 * plan): the parent's work in one place. A left list holds Overview, one tab
 * for each open part - waiting-on-you ones first, past eight the rest under
 * More - and one Closed tab. Overview gathers what needs the captain, what
 * works, where the closed parts stand and the goal. A part's tab draws its
 * open cards whole, its past cards as links, and its own parts one level
 * deep. It reads only the parent link and the cards the shell already holds.
 */
export function TaskPartsView({
  detail,
  theme,
  onPicture,
}: {
  detail: TaskDetail;
  theme: Theme;
  onPicture: OnPicture;
}) {
  const parts = useMemo(() => detail.parts ?? [], [detail.parts]);
  const cards = useShellStore((s) => s.cards);
  const [picked, setPicked] = useState(() => pickedTabs.get(detail.id) ?? OVERVIEW);
  const [moreOpen, setMoreOpen] = useState(false);
  // The card the Next button last stepped to; the part tab it opens focuses it.
  const [stepped, setStepped] = useState<string | null>(null);
  const [landing, setLanding] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // A part's own parts and its past cards come from its own detail read: the
  // parts that have parts, and the part whose tab is open.
  const reading = useMemo(() => {
    const ids = parts.filter((part) => part.children.total > 0).map((part) => part.id);
    if (parts.some((part) => part.id === picked) && !ids.includes(picked)) ids.push(picked);
    return ids;
  }, [parts, picked]);
  const details = useTaskDetails(reading);
  const subparts = useMemo(() => {
    const map = new Map<string, readonly TaskView[]>();
    for (const part of parts) {
      const own = details.get(part.id)?.parts;
      if (own && own.length > 0) map.set(part.id, own);
    }
    return map;
  }, [parts, details]);

  const open = useMemo(() => cards.filter(isOpenCard), [cards]);
  const needs = useMemo(() => needsYouOf(parts, subparts, open), [parts, subparts, open]);
  const layout = useMemo(
    () => partsLayoutOf(parts, new Set(needs.map((need) => need.tab.id))),
    [parts, needs],
  );

  // A closed part that still needs the captain, itself or through its own part, keeps a panel under Closed.
  const known = new Set([OVERVIEW, CLOSED, ...parts.map((p) => p.id)]);
  const selected =
    known.has(picked) && !(picked === CLOSED && layout.closed.length === 0) ? picked : OVERVIEW;
  const listed = layout.closed.some((part) => part.id === selected) ? CLOSED : selected;
  const inMore = layout.more.some((part) => part.id === selected);
  const moreShown = moreOpen || inMore;

  const pick = (id: string) => {
    pickedTabs.set(detail.id, id);
    setPicked(id);
  };
  const step = () => {
    const need = nextNeed(needs, stepped);
    if (!need) return;
    setStepped(need.card.id);
    setLanding(need.card.id);
    pick(need.tab.id);
  };
  // Focus follows the step once the part's tab has drawn the card.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a card that arrives after the step re-runs it
  useLayoutEffect(() => {
    if (landing === null) return;
    const node = document.querySelector<HTMLElement>(
      `[data-task-parts] [data-part-card="${CSS.escape(landing)}"]`,
    );
    if (!node) return;
    node.scrollIntoView({ block: "nearest" });
    node.focus({ preventScroll: true });
    setLanding(null);
  }, [landing, selected, needs]);

  const onListKey = (event: KeyboardEvent) => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const nodes = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
    const at = nodes.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const to =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? nodes.length - 1
          : (at + (event.key === "ArrowDown" ? 1 : -1) + nodes.length) % nodes.length;
    nodes[to]?.focus();
  };

  if (parts.length === 0)
    return (
      <p data-task-parts="" data-task-parts-empty="" className="fm-task-parts-none">
        {m.taskPartsNoParts()}
      </p>
    );

  const tab = (id: string, label: React.ReactNode, extra?: Record<string, string | undefined>) => (
    <button
      key={id}
      type="button"
      role="tab"
      id={`parts-tab-${id}`}
      aria-selected={listed === id}
      aria-controls="parts-panel"
      tabIndex={listed === id ? 0 : -1}
      data-parts-tab={id}
      {...extra}
      onClick={() => pick(id)}
    >
      {label}
    </button>
  );
  const partTab = (part: TaskView) =>
    tab(
      part.id,
      <PartLineTab part={part} waits={needs.some((need) => need.tab.id === part.id)} />,
      {
        "data-parts-tab-key": part.key,
      },
    );

  const selectedPart = parts.find((part) => part.id === selected);
  return (
    <div data-task-parts="" className="fm-task-parts">
      <div
        ref={list}
        role="tablist"
        aria-orientation="vertical"
        aria-label={m.taskTabParts()}
        className="list"
        data-parts-list=""
        onKeyDown={onListKey}
      >
        {tab(OVERVIEW, <span className="name">{m.taskPartsOverview()}</span>)}
        {layout.tabs.map(partTab)}
        {layout.more.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={false}
            aria-expanded={moreShown}
            tabIndex={-1}
            data-parts-more=""
            onClick={() => setMoreOpen(!moreShown)}
          >
            <span className="name">{m.taskPartsMore()}</span>
            <span className="count">{formatNumber(layout.more.length)}</span>
          </button>
        )}
        {moreShown && layout.more.map(partTab)}
        {layout.closed.length > 0 &&
          tab(
            CLOSED,
            <>
              <span className="name">{m.taskPartsClosed()}</span>
              <span className="count" data-parts-closed-count="">
                {formatNumber(layout.closed.length)}
              </span>
            </>,
          )}
      </div>
      <div
        id="parts-panel"
        role="tabpanel"
        aria-labelledby={`parts-tab-${listed}`}
        className="panel"
        data-parts-panel={selected}
      >
        {selected === OVERVIEW && (
          <Overview
            detail={detail}
            needs={needs}
            working={workingPartsOf(layout.tabs, layout.more)}
            closed={layout.closed}
            onStep={step}
            onPick={(need) => {
              setStepped(need.card.id);
              setLanding(need.card.id);
              pick(need.tab.id);
            }}
            onPickPart={pick}
          />
        )}
        {selected === CLOSED && <ClosedParts closed={layout.closed} />}
        {selectedPart && (
          <PartPanel
            part={selectedPart}
            detail={details.get(selectedPart.id)}
            subparts={subparts.get(selectedPart.id) ?? []}
            cards={needs.flatMap(({ card, owner }) => {
              const full = open.find((each) => each.id === card.id);
              return full ? [{ card: full, ownerId: owner.id }] : [];
            })}
            theme={theme}
            onPicture={onPicture}
          />
        )}
      </div>
    </div>
  );
}

function PartLineTab({ part, waits }: { part: TaskView; waits: boolean }) {
  return (
    <>
      <TaskStatusMark reading={taskStatusOf(part)} nativeTitle={false} />
      <span className="name" data-parts-waiting={waits ? "" : undefined}>
        {part.title}
      </span>
      <span className="key">{part.key || part.id}</span>
    </>
  );
}

function Overview({
  detail,
  needs,
  working,
  closed,
  onStep,
  onPick,
  onPickPart,
}: {
  detail: TaskDetail;
  needs: PartNeed[];
  working: TaskView[];
  closed: TaskView[];
  onStep: () => void;
  onPick: (need: PartNeed) => void;
  onPickPart: (id: string) => void;
}) {
  const nothing =
    needs.length === 0 && working.length === 0 && closed.length === (detail.parts ?? []).length;
  return (
    <div data-parts-overview="" className="overview">
      {needs.length > 0 && (
        <section data-parts-needs="">
          <header>
            <h3 className="label">{m.taskPartsNeedsYou()}</h3>
            <span className="count">{formatNumber(needs.length)}</span>
            <button type="button" className="next" data-parts-next="" onClick={onStep}>
              {m.taskPartsNext()}
            </button>
          </header>
          <ul>
            {needs.map((need) => (
              <li key={need.card.id}>
                <button
                  type="button"
                  className="row"
                  data-parts-need={need.card.id}
                  onClick={() => onPick(need)}
                >
                  <span className="title">{need.card.title}</span>
                  <span className="key">{need.owner.key || need.owner.id}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {working.length > 0 && (
        <section data-parts-working="">
          <h3 className="label">{m.taskPartsWorking()}</h3>
          <ul>
            {working.map((part) => (
              <li key={part.id}>
                <button
                  type="button"
                  className="row"
                  data-parts-working-part={part.key}
                  onClick={() => onPickPart(part.id)}
                >
                  <PartLine part={part} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {closed.length > 0 && (
        <section data-parts-stands="">
          <h3 className="label">{m.taskPartsWhereItStands()}</h3>
          <ul>
            {closed.map((part) => (
              <li key={part.id} className="line" data-parts-stand={part.key}>
                <span className="key">{part.key || part.id}</span>
                <span className="said">{standsLineOf(part)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {nothing && <p className="none">{m.taskPartsNothingOpen()}</p>}
      {detail.goal && (
        <section data-parts-goal="">
          <h3 className="label">{m.cardRecordGoal()}</h3>
          <p className="goal">{detail.goal}</p>
        </section>
      )}
    </div>
  );
}

function ClosedParts({ closed }: { closed: TaskView[] }) {
  return (
    <ul data-parts-closed="" className="closed">
      {closed.map((part) => (
        <li key={part.id} data-parts-stand={part.key}>
          <button
            type="button"
            className="row"
            onClick={() => void openTaskFromKey(part).catch(() => {})}
          >
            <PartLine part={part} />
          </button>
          {reportedOf(part) !== null && <p className="said">{reportedOf(part)}</p>}
        </li>
      ))}
    </ul>
  );
}

/** One part's tab: its open cards whole, its past cards as links, its own parts one level deep. */
function PartPanel({
  part,
  detail,
  subparts,
  cards,
  theme,
  onPicture,
}: {
  part: TaskView;
  detail: TaskDetail | undefined;
  subparts: readonly TaskView[];
  /** The open cards of every part, in the stack's order, each with the task it belongs to. */
  cards: readonly { card: Card; ownerId: string }[];
  theme: Theme;
  onPicture: OnPicture;
}) {
  const cardsOf = (id: string) =>
    cards.filter((each) => each.ownerId === id).map((each) => each.card);
  const own = cardsOf(part.id);
  const past = (detail?.cards ?? []).filter((card) => card.state === "closed");
  const waiting = own.length > 0 || subparts.some((sub) => cardsOf(sub.id).length > 0);
  return (
    <div data-parts-part={part.key} className="part">
      <header>
        <TaskStatusMark reading={taskStatusOf(part)} nativeTitle={false} />
        <h3 className="title">{part.title}</h3>
        <button
          type="button"
          className="home"
          data-parts-home={part.key}
          onClick={() => void openTaskFromKey(part).catch(() => {})}
        >
          {m.taskPartsOpenRecord({ key: part.key || part.id })}
        </button>
      </header>
      {own.map((card) => (
        <PartCard key={card.id} card={card} theme={theme} onPicture={onPicture} />
      ))}
      {!waiting && !isClosedPart(part) && <p className="none">{m.taskPartsNoOpenCard()}</p>}
      {past.length > 0 && (
        <section data-parts-past="">
          <h3 className="label">{m.taskPartsPastCards()}</h3>
          <ul>
            {past.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  className="link"
                  data-parts-past-card={card.id}
                  onClick={() => void window.infinitary.cards.showPast(card.id).catch(() => {})}
                >
                  {card.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {subparts.length > 0 && (
        <section data-parts-subparts="">
          <h3 className="label">{m.taskPartsItsParts()}</h3>
          <ul>
            {subparts.map((sub) => (
              <li key={sub.id} data-parts-subpart={sub.key}>
                <div className="subrow">
                  <span className="row static">
                    <PartLine part={sub} />
                  </span>
                  <button
                    type="button"
                    className="home"
                    data-parts-home={sub.key}
                    onClick={() => void openTaskFromKey(sub).catch(() => {})}
                  >
                    {m.taskPartsOpenRecord({ key: sub.key || sub.id })}
                  </button>
                </div>
                {cardsOf(sub.id).map((card) => (
                  <PartCard key={card.id} card={card} theme={theme} onPicture={onPicture} />
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
