type ThreadPanel = {
  source: string;
  runbook: string | null;
  panel: unknown;
  views: readonly string[];
  manifest: { threadViews?: readonly string[] };
};

/** A loaded personal panel may expose only its own declared card views. */
export function grantedPanelThreadViews(entry: ThreadPanel | undefined): string[] {
  if (!entry || entry.source !== "yours" || entry.runbook !== null || !entry.panel) return [];
  return (entry.manifest.threadViews ?? []).filter((view) => entry.views.includes(view));
}

export function panelThreadViewAllowed(
  entry: ThreadPanel | undefined,
  enabled: boolean,
  view: string,
): boolean {
  return enabled && grantedPanelThreadViews(entry).includes(view);
}

export function panelThreadViewProp(
  entry: ThreadPanel,
  drawable: boolean,
): { threadViews?: string[] } {
  const views = drawable ? grantedPanelThreadViews(entry) : [];
  return views.length ? { threadViews: views } : {};
}
