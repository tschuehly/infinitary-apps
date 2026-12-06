import { type CoreInvokeChannel, parseInvokeRequest } from "@shared/ipc";
import type { BrowserViewer } from "../browser/browserViews";
import type { CoreServices } from "../coreServices";

export const PANEL_THREAD_VIEWER_CHANNELS: ReadonlySet<CoreInvokeChannel> = new Set([
  "inf:panel-thread:open",
  "inf:panel-thread:proposal",
  "inf:panel-thread:confirm",
  "inf:panel-thread:cancel",
  "inf:panel-thread:revoke",
  "inf:panel-thread:close",
  "inf:panel-thread:read",
  "inf:panel-thread:status",
  "inf:panel-thread:release",
  "inf:panel-thread:recover-draft",
  "inf:panel-thread:send",
]);

/** A view uses its own mount; draft recovery checks the stored binding and send identity. */
export async function answerPanelThreadView(
  channel: CoreInvokeChannel,
  rawArgs: unknown,
  viewer: BrowserViewer,
  services: CoreServices,
): Promise<unknown> {
  if (channel === "inf:panel-thread:open") {
    const [target] = parseInvokeRequest("inf:panel-thread:open", rawArgs);
    return services.panelThreadViews.open(viewer, target);
  }
  if (channel === "inf:panel-thread:proposal") {
    const [{ panel, view, mount }] = parseInvokeRequest("inf:panel-thread:proposal", rawArgs);
    return services.panelThreadViews.proposal(viewer, panel, view, mount);
  }
  if (channel === "inf:panel-thread:confirm") {
    const [{ panel, view, mount, proposalId }] = parseInvokeRequest(
      "inf:panel-thread:confirm",
      rawArgs,
    );
    return services.panelThreadViews.confirm(viewer, panel, view, mount, proposalId);
  }
  if (channel === "inf:panel-thread:cancel") {
    const [{ panel, view, mount, proposalId }] = parseInvokeRequest(
      "inf:panel-thread:cancel",
      rawArgs,
    );
    return { changed: services.panelThreadViews.cancel(viewer, panel, view, mount, proposalId) };
  }
  if (channel === "inf:panel-thread:revoke") {
    const [{ panel, view, mount, bindingId }] = parseInvokeRequest(
      "inf:panel-thread:revoke",
      rawArgs,
    );
    return { changed: services.panelThreadViews.revoke(viewer, panel, view, mount, bindingId) };
  }
  if (channel === "inf:panel-thread:close") {
    const [mount] = parseInvokeRequest("inf:panel-thread:close", rawArgs);
    services.panelThreadViews.close(viewer, mount);
    return { ok: true as const };
  }
  if (channel === "inf:panel-thread:read") {
    const [{ panel, view, mount }] = parseInvokeRequest("inf:panel-thread:read", rawArgs);
    return services.panelThreadViews.read(viewer, panel, view, mount);
  }
  if (channel === "inf:panel-thread:status") {
    const [{ panel, view, mount, bindingId, requestId }] = parseInvokeRequest(
      "inf:panel-thread:status",
      rawArgs,
    );
    return services.panelThreadViews.status(viewer, panel, view, mount, bindingId, requestId);
  }
  if (channel === "inf:panel-thread:release") {
    const [{ panel, view, mount, bindingId, requestId }] = parseInvokeRequest(
      "inf:panel-thread:release",
      rawArgs,
    );
    return services.panelThreadViews.release(viewer, panel, view, mount, bindingId, requestId);
  }
  if (channel === "inf:panel-thread:recover-draft") {
    const [{ cardId, requestId }] = parseInvokeRequest("inf:panel-thread:recover-draft", rawArgs);
    return services.panelThreadViews.recoverDraft(cardId, requestId);
  }
  if (channel === "inf:panel-thread:send") {
    const [input] = parseInvokeRequest("inf:panel-thread:send", rawArgs);
    return services.panelThreadViews.send(viewer, input);
  }
  throw new Error("Not a panel thread viewer channel");
}
