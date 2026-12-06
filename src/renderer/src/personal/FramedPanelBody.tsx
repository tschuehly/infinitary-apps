import * as m from "@shared/i18n/messages.generated";
import type { PanelThreadRow } from "@shared/panelThread";
import type { PanelAskVia } from "@shared/personal/contracts";
import {
  type PanelIntegrationsRequest,
  type PersonalExtensionView,
  personalDraftPanelId,
} from "@shared/personal/manifest";
import type { PanelBodySaid, PanelFrameConfig, PanelModule } from "@shared/plugins/frameDocument";
import type { BuiltinFramePanel } from "@shared/plugins/frameLib";
import type { SidePanelSize } from "@shared/plugins/manifest";
import { frameReads } from "@shared/reads";
import type React from "react";
import {
  type ComponentType,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePanelKeys } from "../app/keyHints";
import { useShellStore } from "../app/store";
import { threadColumnWidth, threadPlacement } from "../cards/threadGeometry";
import { Button } from "../design";
import type { PanelCardBodyProps, PanelSource } from "../plugins/contributions";
import { FrameMount, PANEL_UNRESPONSIVE_LINE } from "../plugins/frames/FrameMount";
import { focusFrame } from "../plugins/frames/frameFocus";
import { framePanelActions } from "../plugins/panelActions";
import { onPanelAsk, onPanelFocus } from "../plugins/panelCards";
import { usePanelView } from "../plugins/panelPoint";
import { panelRail } from "../plugins/panelRail";
import { FRAME_PANEL_MAX_AUTO_HEIGHT } from "../plugins/Rail";
import { usePanelCollapsed } from "../plugins/railStore";
import { PanelStatusMark } from "./PanelStatusMark";
import { PanelThreadConfirm } from "./PanelThreadConfirm";
import { PanelThreadConversation } from "./PanelThreadConversation";
import { panelBodies } from "./panelBodies";
import { PanelStoppedLine } from "./panelBoundary";
import { registerPanelRowReveal } from "./panelRowReveal";
import {
  hasUnrelatedPanelDraft,
  panelRowDraft,
  selectPanelRow,
  withPanelRowDraft,
} from "./panelThreadDraft";
import { usePanelThreadSession } from "./usePanelThreadSession";

/**
 * The body of every panel, drawn in the FRAME REALM (one plugin vehicle,
 * Phase A item 4; captain's A1a; INF-2205 piece C): a sandboxed frame at a
 * host of its own - so a renderer process of its own - loading React and
 * the app's components from the shell's pinned lib, and the panel's own
 * compiled code - the app's own panels' from the lib, built with the bundle
 * (docs/ui-plugins.md, "The app's own panels are ordinary folders"); the
 * captain's own, and one he added from elsewhere, from the files the shell
 * read and hashed at mount - with everything it reads host-mediated. One
 * body for every source: whoever made a panel decides only where its code
 * comes from and what it was granted, never how it is drawn. No panel's
 * code runs in the app's own window.
 *
 * What the frame is served is exactly what the panel was granted, as the
 * host holds it: the reads and the views it declared (for one added from
 * elsewhere, the ones the captain agreed to), and its own store slice,
 * which the host binds by id - the frame names a key, never whose slice.
 * Its gestures are declared from what it asked for (`framePanelActions`):
 * the card actions every panel has, pointing for one that reads the board,
 * its moves, and its rail; the asks its header buttons press and F6's ask
 * for focus, the view, whether it is collapsed and the keys its commands
 * have now reach it as view state.
 * Its watchdog is armed: a panel that wedges its own process while it is
 * showing is torn down to a quiet line with a Retry, and its header stops
 * showing the counts that page last sent. A collapsed panel, one off its
 * rail, or any frame while the window is hidden is not stopped for missed
 * pings, so it keeps refreshing when it can run again.
 *
 * A panel of the captain's own may have background work (`server`), which
 * its `invoke` reaches through the host; what the host knows about it and
 * its code cannot say - that work stopped or paused, reads that keep
 * failing, an integration call waiting on the captain - is one mark beside
 * its title in the header (`FramedPanelStatus`), never a line above the
 * frame. Its page on the rail says how its body
 * fared (`panel.body`), for the window's answer about its panels. The
 * version a crewmate is building (`draft`) is drawn by the same body bound
 * apart: its own store and background work, the rail of its out-of-sight
 * copy, and cards, asks, pointing and moves that reach nothing.
 */
export type FramedPanelContent = {
  id: string;
  /** The plugin id it registered under, for the controller's refusals. */
  pluginId: string;
  title: string;
  size: SidePanelSize;
  /** Where its compiled code comes from: the app's own lib, or the version of one of the captain's or one added from elsewhere. */
  code:
    | { source: "builtin" }
    | { source: "installed"; version: string }
    | { source: "personal"; version: string };
  /** The reads it was granted; its frame is served these and no other. */
  reads: string[];
  /** The views of the record it was granted (`sql`); its queries reach these and no other. */
  sql: string[];
  /** It may move the captain's tasks (`moves`): its manifest asks, and for an added one he agreed. */
  moves: boolean;
  /** The settings it may change (`actions`): its manifest names them, and for an added one he agreed. */
  actions?: string[];
  /** Its own code decides whether it shows (`presence` `{ "code": true }`). */
  decides: boolean;
  /** Its personal card views declared for native row questions. */
  threadViews?: readonly string[];
  /** It has background work of its own (`server.ts`), which its `invoke` reaches. */
  server?: boolean;
  /** The app stopped its background work (INF-2205 piece B): the window draws why, and Retry. */
  stopped?: "unresponsive" | "exited";
  /**
   * The app refused its background work for an earlier panel API (INF-2470):
   * the window draws why, and Update panel; `asked` once the update was asked.
   */
  paused?: { asked: boolean };
  /** Its integration calls waiting on the captain or turned down: the window draws each, and Ask again. */
  integrationAsks?: NonNullable<PersonalExtensionView["integrationAsks"]>;
  /** Its reads that keep failing (docs/personal-panels.md, "Reads that keep failing"). */
  failing?: NonNullable<PersonalExtensionView["failing"]>;
  /** The version a crewmate is building, drawn out of sight ("Built apart"). */
  draft?: true;
};

/**
 * The mark beside a framed panel's title (`SidePanelBinding.Status`): its
 * stopped or paused background work, its reads that keep failing and its
 * integration calls waiting on the captain or turned down.
 */
export function FramedPanelStatus({
  content,
  title,
}: {
  content: FramedPanelContent;
  title: string;
}) {
  return (
    <PanelStatusMark
      id={content.id}
      title={title}
      draft={content.draft === true}
      status={{
        ...(content.stopped ? { stopped: content.stopped } : {}),
        ...(content.failing ? { failing: content.failing } : {}),
        ...(content.paused ? { paused: content.paused } : {}),
        ...(content.integrationAsks ? { integrationAsks: content.integrationAsks } : {}),
      }}
    />
  );
}

/**
 * The page can no longer refresh what it last said. The header says the
 * panel stopped, never those counts as if they were current. Retry mounts
 * a fresh page, which says the counts again.
 */
function notePanelStopped(panel: string): void {
  panelRail.summarize(panel, [{ text: m.panelUnresponsiveLine() }]);
}

/** The compiled version a page draws: the lib's own, or a pinned version of a panel's graph. */
function versionOf(content: FramedPanelContent): string {
  return content.code.source === "builtin" ? "builtin" : content.code.version;
}

/** The module a page of the panel draws: the panel, or one of its card views. */
function moduleOf(
  source: FramedPanelContent["code"]["source"],
  id: string,
  version: string,
  draft: boolean,
  view?: string,
): PanelModule {
  const viewed = view === undefined ? {} : { view };
  if (source === "builtin") return { source, id: id as BuiltinFramePanel, ...viewed };
  if (source === "installed") return { source, id, version, ...viewed };
  return { source, id, version, ...(draft ? { draft: true as const } : {}), ...viewed };
}

/** A call into the panel's background work, which the host runs where that work runs. */
/** The frame inside `holder`, found when asked: the mount renders it after this does. */
function useFrameOf(holder: React.RefObject<HTMLDivElement | null>) {
  return useMemo(() => () => holder.current?.querySelector("iframe") ?? null, [holder]);
}

function serverCall(id: string, draft: boolean) {
  return async (action: string, input: unknown): Promise<unknown> => {
    const { plugins } = window.infinitary;
    const result = draft
      ? await plugins.invoke(id, action, input, { draft: true })
      : await plugins.invoke(id, action, input);
    if (!result.ok) throw new Error(result.error);
    return result.result;
  };
}

/** A page's calls on its panel's integrations; the core reads what it may reach from its manifest. */
function integrationsCall(id: string, draft: boolean) {
  return (request: PanelIntegrationsRequest): Promise<unknown> =>
    draft
      ? window.infinitary.plugins.integrations(id, request, { draft: true })
      : window.infinitary.plugins.integrations(id, request);
}

/** What one page of the panel may ask the host, declared from what it was granted. */
function usePage(
  content: FramedPanelContent,
  frame: () => HTMLIFrameElement | null,
  card?: string,
  onAnnotate?: (row: PanelThreadRow) => void,
  onRowRevealed?: (requestId: string, available: boolean) => void,
) {
  const { id, title, moves, decides } = content;
  const own = content.code.source === "builtin";
  const personal = content.code.source === "personal";
  const draft = content.draft === true;
  const server = content.server === true;
  const version = versionOf(content);
  const reads = content.reads.join(",");
  const changes = useChanges(content).join(",");
  return useMemo(() => {
    // Only the captain's own panel on its rail answers how its body fared.
    const onBody =
      personal && !draft && card === undefined
        ? (said: PanelBodySaid) => panelBodies.note(id, { version, ...said })
        : undefined;
    return framePanelActions({
      panel: { id, title, own },
      frame,
      ...(card === undefined ? {} : { card }),
      ...(onAnnotate ? { onAnnotate } : {}),
      ...(onRowRevealed ? { onRowRevealed } : {}),
      reads: reads ? reads.split(",") : [],
      moves,
      ...(changes ? { settings: changes.split(",") } : {}),
      decides,
      ...(server ? { server: serverCall(id, draft) } : {}),
      ...(own ? {} : { integrations: integrationsCall(id, draft) }),
      ...(onBody ? { onBody } : {}),
      ...(draft ? { draft: { id: personalDraftPanelId(id) } } : {}),
    });
  }, [
    id,
    title,
    own,
    personal,
    draft,
    server,
    version,
    frame,
    card,
    onAnnotate,
    onRowRevealed,
    reads,
    moves,
    changes,
    decides,
  ]);
}

/**
 * The settings a page may change: its grant, only in the window of the
 * computer holding the first mate, since the change reaches no other
 * (docs/ui-plugins.md, "Changing settings"); a view of another one gets none.
 */
function useChanges(content: FramedPanelContent): readonly string[] {
  const view = useShellStore((s) => s.thisMac?.role === "view");
  return view ? [] : (content.actions ?? []);
}

/** The frame config's reads and views, and the controller's, from a content's lists. */
function useGrants(content: FramedPanelContent) {
  const readsKey = content.reads.join(",");
  const viewsKey = content.sql.join(",");
  return useMemo(
    () => ({
      config: {
        reads: readsKey ? (readsKey.split(",") as PanelFrameConfig["reads"]) : [],
        sql: viewsKey ? (viewsKey.split(",") as PanelFrameConfig["sql"]) : [],
      },
      ...frameReads(readsKey ? readsKey.split(",") : [], viewsKey ? viewsKey.split(",") : []),
    }),
    [readsKey, viewsKey],
  );
}

/** The presses of each header button, counted, and how the latest of each came. */
type AskCounts = { counts: Record<string, number>; via: Record<string, PanelAskVia> };

export function FramedPanelBody({ content }: { content: FramedPanelContent }) {
  const theme = useShellStore((s) => s.theme);
  const { id, pluginId, title, size } = content;
  const version = versionOf(content);
  const grants = useGrants(content);
  const moves = content.moves;
  const settings = useChanges(content).length > 0;
  const server = content.server === true;
  const source = content.code.source;
  const draft = content.draft === true;
  /** Where its rail is kept: its own panel's, or its draft's out-of-sight copy. */
  const drawn = draft ? personalDraftPanelId(id) : id;
  const panel = useMemo(
    () => ({
      module: moduleOf(source, id, version, draft),
      config: {
        id,
        ...grants.config,
        ...(moves ? { moves } : {}),
        ...(settings ? { settings } : {}),
        ...(server ? { server } : {}),
      },
    }),
    [id, version, source, draft, grants, moves, settings, server],
  );
  const store = useMemo(
    () => ({ extensionId: id, ...(draft ? { draft: true as const } : {}) }),
    [id, draft],
  );
  const holder = useRef<HTMLDivElement>(null);
  const frame = useFrameOf(holder);
  const page = usePage(content, frame);
  const [born, setBorn] = useState(false);
  const [asks, setAsks] = useState<AskCounts>({ counts: {}, via: {} });
  const [focus, setFocus] = useState(0);
  // A press of a header button that puts up no card, heard once the panel's
  // document is born, drawn or not: a page that lists nothing draws nothing
  // until the press opens something in it. The window gives its frame focus,
  // as a click on it would, and the count pushed as view state after the
  // birth tells the document which.
  useEffect(() => {
    if (!born || draft) return;
    return onPanelAsk(id, (button, via) => {
      // The press may have just brought the panel out of its collapse, and
      // its page kept running out of sight: its frame takes focus once it shows.
      requestAnimationFrame(() => {
        focusFrame(frame());
        setAsks((now) => ({
          counts: { ...now.counts, [button]: (now.counts[button] ?? 0) + 1 },
          via: { ...now.via, [button]: via },
        }));
      });
    });
  }, [born, draft, id, frame]);
  // F6 into the panel: the window gave its frame focus; the count tells its
  // document to put focus where a person starts in it.
  useEffect(() => {
    if (!born || draft) return;
    return onPanelFocus(id, () => setFocus((n) => n + 1));
  }, [born, draft, id]);
  const view = usePanelView(content.reads.includes("tasks.board"));
  // A draft is never collapsed: there is nothing of the captain's to fold.
  const collapsed = usePanelCollapsed(id) && !draft;
  // The keys its commands have now; a draft's commands reach nothing, so it has none.
  const keys = usePanelKeys(draft ? null : id);
  const state = useMemo(
    () => ({ asks: asks.counts, askedBy: asks.via, focus, view, collapsed, keys }),
    [asks, focus, view, collapsed, keys],
  );
  return (
    <div
      ref={holder}
      data-framed-panel={id}
      data-personal-panel={source === "personal" ? id : undefined}
      data-installed-panel={source === "installed" ? id : undefined}
      data-installed-version={source === "installed" ? version : undefined}
      style={{ display: "contents" }}
    >
      <FrameMount
        title={title}
        panel={panel}
        spec={{
          pluginId,
          reads: grants.reads,
          grant: grants.grant,
          actions: page.actions,
          onAction: (actionId, value) => page.onAction(actionId, value),
          store,
          state,
          onBorn: () => setBorn(true),
          onUnresponsive: () => {
            notePanelStopped(drawn);
            if (source === "personal" && !draft) {
              panelBodies.note(id, {
                version,
                state: "stopped",
                why: PANEL_UNRESPONSIVE_LINE,
              });
            }
          },
        }}
        theme={theme}
        layout={size === "fill" ? "fill" : "auto"}
        minAutoHeight={0}
        maxAutoHeight={FRAME_PANEL_MAX_AUTO_HEIGHT}
      />
    </div>
  );
}

/**
 * One card of a panel drawn in the frame realm, on the stack: its card view
 * drawn like its panel - a frame of its own, from the same compiled code
 * and served the same reads, views and store slice - with the card's id in
 * its config and its data, revision and kept place pushed as view state,
 * so a revised card is heard without a new document. An Escape nothing in
 * it used hides the card. The code is a source of its own, not the rail's,
 * so a card stays drawable while its panel shows nothing.
 */
export function framedCardBody(
  source: PanelSource<FramedPanelContent>,
): ComponentType<PanelCardBodyProps> {
  return function FramedCardBody(props: PanelCardBodyProps) {
    const content = useSyncExternalStore(source.subscribe, source.get, source.get);
    if (!content) return <Unloaded onDrawn={props.onDrawn} />;
    return <FramedCard content={content} {...props} />;
  };
}

/** The panel's code is not here this moment: the card says so, quietly. */
function Unloaded({ onDrawn }: { onDrawn: () => void }) {
  useEffect(() => onDrawn(), [onDrawn]);
  return <PanelStoppedLine card />;
}

function FramedCard({
  content,
  card,
  theme,
  onDrawn,
  onEscape,
}: PanelCardBodyProps & { content: FramedPanelContent }) {
  const { id, pluginId } = content;
  const version = versionOf(content);
  const source = content.code.source;
  const grants = useGrants(content);
  const cardId = card.id;
  const cardView = card.view;
  const moves = content.moves;
  const settings = useChanges(content).length > 0;
  const server = content.server === true;
  const threadEligible =
    source === "personal" &&
    content.draft !== true &&
    content.threadViews?.includes(cardView) === true;
  const [threadMount, setThreadMount] = useState<string | null>(null);
  useEffect(() => {
    const api = window.infinitary.panelThread;
    if (!threadEligible || !api) return;
    let generation = 0;
    let mounted: string | undefined;
    const close = (mount: string) => {
      void api.close(mount).catch(() => console.error("Could not close the panel thread view"));
    };
    const syncVisibility = () => {
      const current = ++generation;
      if (mounted) close(mounted);
      mounted = undefined;
      setThreadMount(null);
      if (document.visibilityState !== "visible") return;
      void api.open({ panel: id, view: cardView, card: cardId }).then(
        (result) => {
          if (!("mount" in result)) return;
          if (current !== generation) {
            close(result.mount);
            return;
          }
          mounted = result.mount;
          setThreadMount(result.mount);
        },
        () => {
          if (current === generation) setThreadMount(null);
        },
      );
    };
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
    return () => {
      generation += 1;
      document.removeEventListener("visibilitychange", syncVisibility);
      if (mounted) close(mounted);
    };
  }, [threadEligible, id, cardView, cardId]);
  const { session, refresh } = usePanelThreadSession(id, cardView, threadMount);
  const [blockedRow, setBlockedRow] = useState<{ first: string; second: string } | null>(null);
  const [otherDraft, setOtherDraft] = useState(false);
  const [threadOpen, setThreadOpen] = useState(false);
  const proposalId = session?.proposal?.id;
  const boundCardId = session?.card?.id;
  const bindingId = session?.bindingId;
  useEffect(() => {
    if (proposalId) setThreadOpen(true);
  }, [proposalId]);
  const pendingRef = useRef(false);
  const annotateRef = useRef<(row: PanelThreadRow) => void>(() => {});
  annotateRef.current = (next) => {
    const anchor = session?.card?.id;
    if (!anchor || !session.bindingId) return;
    const state = useShellStore.getState();
    const notes = state.replyNotes[anchor] ?? [];
    if (
      hasUnrelatedPanelDraft(notes, state.replyDrafts[anchor] ?? "", { panel: id, view: cardView })
    ) {
      setOtherDraft(true);
      setBlockedRow(null);
      setThreadOpen(true);
      return;
    }
    setOtherDraft(false);
    const selection = selectPanelRow(
      panelRowDraft(notes),
      next,
      state.replyDrafts[anchor] ?? "",
      pendingRef.current || notes.some((note) => note.panelDelivery !== undefined),
    );
    if (selection.blocked) {
      setBlockedRow({ first: selection.selected.label, second: selection.requested.label });
      return;
    }
    setBlockedRow(null);
    setThreadOpen(true);
    useShellStore.setState((current) => ({
      replyNotes: {
        ...current.replyNotes,
        [anchor]: withPanelRowDraft(current.replyNotes[anchor] ?? [], selection.selected, {
          panel: id,
          view: cardView,
        }),
      },
    }));
  };
  const annotate = useCallback((row: PanelThreadRow) => annotateRef.current(row), []);
  const panel = useMemo(
    () => ({
      module: moduleOf(source, id, version, false, cardView),
      config: {
        id,
        ...grants.config,
        card: { id: cardId },
        ...(threadEligible ? { rowAnnotation: true } : {}),
        ...(moves ? { moves } : {}),
        ...(settings ? { settings } : {}),
        ...(server ? { server } : {}),
      },
    }),
    [id, version, source, cardView, cardId, grants, moves, settings, server, threadEligible],
  );
  const holder = useRef<HTMLDivElement>(null);
  const [holderWidth, setHolderWidth] = useState(0);
  useEffect(() => {
    const node = holder.current;
    if (!node || !threadEligible) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setHolderWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [threadEligible]);
  const markPending = useCallback((pending: boolean) => {
    pendingRef.current = pending;
  }, []);
  const [rowReveal, setRowReveal] = useState<{ rowId: string; requestId: string } | null>(null);
  const revealPending = useRef<{
    requestId: string;
    finish: (available: boolean) => void;
    timer: number;
  } | null>(null);
  const rowRevealed = useCallback((requestId: string, available: boolean) => {
    const pending = revealPending.current;
    if (!pending || pending.requestId !== requestId) return;
    window.clearTimeout(pending.timer);
    revealPending.current = null;
    setRowReveal(null);
    pending.finish(available);
  }, []);
  const frame = useFrameOf(holder);
  const page = usePage(
    content,
    frame,
    cardId,
    threadEligible ? annotate : undefined,
    threadEligible ? rowRevealed : undefined,
  );
  // The frame's name is the card's title as it opened: a new name would be a new document.
  const [title] = useState(card.title);
  // Its data, revision and kept place ride view state: the runtime hands the
  // page the place it finds at its birth, so a page born again finds the latest.
  const view = usePanelView(content.reads.includes("tasks.board"));
  const keys = usePanelKeys(id);
  const state = useMemo(
    () => ({
      card: {
        data: card.data,
        kept: card.kept,
        revision: card.revision,
        ...(rowReveal ? { reveal: rowReveal } : {}),
      },
      view,
      keys,
    }),
    [card.data, card.kept, card.revision, view, keys, rowReveal],
  );
  const fill = card.height === "fill";
  const threadAvailable =
    !!threadMount && !!session && (!!session.proposal || !!(session.card && session.bindingId));
  const beside = threadPlacement(holderWidth, 0).home === "beside";
  useEffect(() => {
    if (!threadMount || !boundCardId || !bindingId || proposalId) return;
    const stop = registerPanelRowReveal(
      boundCardId,
      content.id,
      cardView,
      (rowId) =>
        new Promise<boolean>((resolve) => {
          const previous = revealPending.current;
          if (previous) {
            window.clearTimeout(previous.timer);
            previous.finish(false);
          }
          if (!beside) setThreadOpen(false);
          const requestId = crypto.randomUUID();
          const finish = (available: boolean) => {
            if (!available && !beside) setThreadOpen(true);
            resolve(available);
          };
          const timer = window.setTimeout(() => rowRevealed(requestId, false), 3000);
          revealPending.current = { requestId, finish, timer };
          setRowReveal({ rowId, requestId });
        }),
    );
    return () => {
      stop();
      const pending = revealPending.current;
      if (pending) {
        window.clearTimeout(pending.timer);
        revealPending.current = null;
        pending.finish(false);
      }
    };
  }, [threadMount, boundCardId, bindingId, proposalId, content.id, cardView, beside, rowRevealed]);
  return (
    <div
      ref={holder}
      data-panel-card-page=""
      data-panel-thread-mounted={threadMount ? "" : undefined}
      data-framed-panel={id}
      data-personal-panel={source === "personal" ? id : undefined}
      data-installed-panel={source === "installed" ? id : undefined}
      data-installed-version={source === "installed" ? version : undefined}
      style={
        fill
          ? {
              height: "100%",
              ...(threadEligible ? { display: "flex", flexDirection: "column" } : {}),
            }
          : undefined
      }
    >
      {threadAvailable && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={() => setThreadOpen((open) => !open)}>
            {threadOpen && !beside ? card.title : m.cardThreadLabel()}
          </Button>
        </div>
      )}
      <div
        style={{ display: "flex", minHeight: 0, minWidth: 0, ...(fill ? { flex: "1 1 0" } : {}) }}
      >
        <div
          style={{
            minWidth: 0,
            minHeight: 0,
            flex: "1 1 0",
            display: threadOpen && threadAvailable && !beside ? "none" : undefined,
            ...(fill ? { height: "100%" } : {}),
          }}
        >
          <FrameMount
            title={title}
            panel={panel}
            spec={{
              pluginId,
              reads: grants.reads,
              grant: grants.grant,
              actions: page.actions,
              onAction: (actionId, value) => page.onAction(actionId, value),
              store: { extensionId: id },
              state,
              onEscape,
              onUnresponsive: () => {
                // A card has no rail summary. The callback still arms the watchdog.
              },
            }}
            theme={theme}
            layout={fill ? "fill" : "auto"}
            minAutoHeight={0}
            maxAutoHeight={Number.POSITIVE_INFINITY}
            onDrawn={onDrawn}
            onMountError={onDrawn}
          />
        </div>
        {threadMount && session && threadAvailable && (
          <aside
            style={{
              display: threadOpen ? "flex" : "none",
              flexDirection: "column",
              minHeight: 0,
              minWidth: 0,
              ...(beside
                ? { width: threadColumnWidth(holderWidth), flex: "0 0 auto" }
                : { flex: "1 1 0" }),
            }}
          >
            {otherDraft && <p role="status">{m.panelThreadOtherDraft()}</p>}
            {blockedRow && <p role="status">{m.panelThreadSwitchBlocked(blockedRow)}</p>}
            {session.proposal ? (
              <PanelThreadConfirm
                panel={id}
                view={cardView}
                mount={threadMount}
                session={session}
                refresh={refresh}
              />
            ) : session.card && session.bindingId ? (
              <PanelThreadConversation
                panel={id}
                view={cardView}
                mount={threadMount}
                bindingId={session.bindingId}
                card={session.card}
                onPending={markPending}
              />
            ) : null}
          </aside>
        )}
      </div>
    </div>
  );
}
