import { z } from "zod";

export const PERSONAL_PANEL_THREAD = "personal-panel-thread";

import { PANEL_CARD_DATA_MAX_BYTES } from "./plugins/panelCards.ts";

/** A panel supplies row data; it does not name a recipient or send a message. */
export const panelThreadRowSchema = z.strictObject({
  id: z.string().min(1).max(240),
  label: z.string().min(1).max(240),
  snapshot: z.string().max(2_000),
});
export type PanelThreadRow = z.infer<typeof panelThreadRowSchema>;

export function parsePanelThreadRow(value: unknown): PanelThreadRow | undefined {
  const parsed = panelThreadRowSchema.safeParse(value);
  if (!parsed.success) return undefined;
  if (
    new TextEncoder().encode(JSON.stringify(parsed.data)).byteLength > PANEL_CARD_DATA_MAX_BYTES
  ) {
    return undefined;
  }
  return parsed.data;
}
