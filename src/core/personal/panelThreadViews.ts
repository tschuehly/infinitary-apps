import type { CardThread } from "@shared/cards";
import type { BrowserViewer } from "../browser/browserViews";
import type { CardDrafts } from "../orchestrator/cardDrafts";
import type { CardService } from "../orchestrator/cardService";
import type { InboxStore } from "../storage/inboxStore";
import type { PanelThreadBindings } from "../storage/panelThreadBindings";
import type { PanelThreadDeliveries } from "../storage/panelThreadDeliveries";
import type { PanelThreadAuthority } from "./panelThreadAuthority";
import type { PanelThreadCoordinator } from "./panelThreadCoordinator";
import { PanelThreadMounts } from "./panelThreadMounts";
import { PanelThreadSender } from "./panelThreadSender";

type ViewTarget = { panel: string; view: string; card: string };

/** A connection's native view can reach only the thread its mounted personal panel was granted. */
export class PanelThreadViews {
  private readonly mounts = new PanelThreadMounts();
  private readonly watched = new WeakSet<BrowserViewer>();

  constructor(
    private readonly grants: { panelThreadGrant(panel: string, view: string): boolean },
    private readonly bindings: PanelThreadBindings,
    private readonly authority: PanelThreadAuthority,
    private readonly coordinator: PanelThreadCoordinator,
    private readonly deliveries: PanelThreadDeliveries,
    private readonly drafts: CardDrafts,
    private readonly cards: Pick<CardService, "addMessage" | "thread">,
    private readonly inbox: Pick<InboxStore, "enqueue">,
    private readonly admit: (taskId: string, inboxId: number) => void,
    private readonly wake: (taskId: string) => void,
  ) {}

  open(owner: BrowserViewer, target: ViewTarget): { mount: string } | { refusal: "ungranted" } {
    if (!this.grants.panelThreadGrant(target.panel, target.view)) return { refusal: "ungranted" };
    if (!this.watched.has(owner)) {
      this.watched.add(owner);
      owner.onGone(() => {
        this.mounts.closeOwner(owner);
        this.watched.delete(owner);
      });
    }
    return { mount: this.mounts.open({ owner, ...target }) };
  }

  close(owner: BrowserViewer, mount: string): boolean {
    return this.mounts.close(owner, mount);
  }

  proposal(owner: BrowserViewer, panel: string, view: string, mount: string) {
    if (!this.mounts.has(owner, mount, panel, view)) return { refusal: "mount-unavailable" };
    if (!this.grants.panelThreadGrant(panel, view)) return { refusal: "ungranted" };
    const binding = this.bindings.proposal(panel, view);
    if (!binding) return { proposal: null };
    const checked = this.authority.checkTarget(binding);
    return { proposal: binding, ...(checked.ok ? {} : { refusal: checked.reason }) };
  }

  confirm(owner: BrowserViewer, panel: string, view: string, mount: string, proposalId: string) {
    if (!this.mounts.has(owner, mount, panel, view))
      return { ok: false as const, reason: "mount-unavailable" };
    return this.coordinator.confirm(panel, view, proposalId);
  }

  cancel(
    owner: BrowserViewer,
    panel: string,
    view: string,
    mount: string,
    proposalId: string,
  ): boolean {
    if (!this.mounts.has(owner, mount, panel, view)) return false;
    return this.coordinator.cancel(panel, view, proposalId);
  }

  revoke(
    owner: BrowserViewer,
    panel: string,
    view: string,
    mount: string,
    bindingId: string,
  ): boolean {
    if (!this.mounts.has(owner, mount, panel, view)) return false;
    return this.coordinator.revoke(panel, view, bindingId);
  }

  read(
    owner: BrowserViewer,
    panel: string,
    view: string,
    mount: string,
  ): { bindingId: string; thread: CardThread } | { refusal: string } {
    if (!this.mounts.has(owner, mount, panel, view)) return { refusal: "mount-unavailable" };
    const binding = this.bindings.active(panel, view);
    if (!binding) return { refusal: "unbound" };
    const target = this.authority.resolve(panel, view, binding.id);
    if (!target.ok) return { refusal: target.reason };
    return { bindingId: binding.id, thread: this.cards.thread(binding.card) };
  }

  status(
    owner: BrowserViewer,
    panel: string,
    view: string,
    mount: string,
    bindingId: string,
    requestId: string,
  ) {
    if (!this.mounts.has(owner, mount, panel, view)) return { refusal: "mount-unavailable" };
    if (!this.grants.panelThreadGrant(panel, view)) return { refusal: "ungranted" };
    const delivery = this.deliveries.getForPanel(requestId, panel, view, bindingId);
    return delivery ? { delivery } : { refusal: "unknown" };
  }

  release(
    owner: BrowserViewer,
    panel: string,
    view: string,
    mount: string,
    bindingId: string,
    requestId: string,
  ) {
    if (!this.mounts.has(owner, mount, panel, view)) return { refusal: "mount-unavailable" };
    if (!this.grants.panelThreadGrant(panel, view)) return { refusal: "ungranted" };
    const binding = this.bindings.known(panel, view, bindingId);
    if (!binding) return { refusal: "unbound" };
    const delivery = this.deliveries.getForPanel(requestId, panel, view, bindingId);
    if (delivery) return { delivery };
    const resolved = this.drafts.resolvePanelDelivery(
      binding.card,
      binding.lifecycle,
      requestId,
      bindingId,
      false,
    );
    if (!("draft" in resolved)) return { refusal: "draft-unavailable" };
    this.drafts.publishPanelDelivery(resolved.draft);
    return { released: true as const };
  }

  recoverDraft(cardId: string, requestId: string) {
    const draft = this.drafts.read().find((item) => item.cardId === cardId);
    const marker = draft?.notes.find(
      (note) => note.panelDelivery?.requestId === requestId,
    )?.panelDelivery;
    if (!draft || !marker?.panel || !marker.view || !draft.lifecycle)
      return { refusal: "draft-unavailable" };
    const binding = this.bindings.known(marker.panel, marker.view, marker.bindingId);
    if (!binding || binding.card !== cardId || binding.lifecycle !== draft.lifecycle)
      return { refusal: "draft-unavailable" };
    const delivery = this.deliveries.getForPanel(
      requestId,
      marker.panel,
      marker.view,
      marker.bindingId,
    );
    if (delivery) return { delivery };
    const resolved = this.drafts.resolvePanelDelivery(
      cardId,
      binding.lifecycle,
      requestId,
      marker.bindingId,
      false,
    );
    if (!("draft" in resolved)) return { refusal: "draft-unavailable" };
    this.drafts.publishPanelDelivery(resolved.draft);
    return { released: true as const };
  }

  send(
    owner: BrowserViewer,
    input: Parameters<PanelThreadSender["send"]>[0],
  ): ReturnType<PanelThreadSender["send"]> {
    const sender = new PanelThreadSender(
      this.authority,
      this.deliveries,
      this.drafts,
      this.cards,
      this.inbox,
      (mount, panel, view) => this.mounts.has(owner, mount, panel, view),
      this.admit,
      this.wake,
    );
    return sender.send(input);
  }
}
