type Revealer = (rowId: string) => Promise<boolean>;

const revealers = new Map<string, Set<Revealer>>();
const keyOf = (cardId: string, panel: string, view: string) =>
  JSON.stringify([cardId, panel, view]);

/** A shown native panel registers only the thread and view whose row identities it can reveal. */
export function registerPanelRowReveal(
  cardId: string,
  panel: string,
  view: string,
  reveal: Revealer,
): () => void {
  const key = keyOf(cardId, panel, view);
  const registered = revealers.get(key) ?? new Set<Revealer>();
  registered.add(reveal);
  revealers.set(key, registered);
  return () => {
    registered.delete(reveal);
    if (registered.size === 0) revealers.delete(key);
  };
}

export function revealPanelRow(
  cardId: string,
  panel: string,
  view: string,
  rowId: string,
): Promise<boolean> {
  const registered = revealers.get(keyOf(cardId, panel, view));
  if (registered?.size !== 1) return Promise.resolve(false);
  return registered.values().next().value?.(rowId) ?? Promise.resolve(false);
}
