import { z } from "zod";
import { CARD_REPLY_MAX_CHARS, cardThreadSchema } from "../cards";
import { panelThreadRowSchema } from "../panelThread";
import { type ChannelDeclaration, okSchema } from "./common";

const name = z.string().min(1).max(240);
const mounted = z.strictObject({ panel: name, view: name, mount: name });
const binding = z.object({
  id: name,
  panel: name,
  view: name,
  task: name,
  card: name,
  lifecycle: name,
});
const bindingResult = z.union([
  z.object({ ok: z.literal(true), binding }),
  z.object({ ok: z.literal(false), reason: z.string() }),
]);
const delivery = z.object({
  requestId: name,
  bindingId: name,
  payloadHash: z.string(),
  messageId: z.number(),
  inboxId: z.number(),
  state: z.enum(["queued", "delivered", "refused", "unknown"]),
});

export const panelThreadChannels = {
  "inf:panel-thread:prepare": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([z.strictObject({ panel: name, view: name, task: name, card: name })]),
    response: bindingResult,
  },
  "inf:panel-thread:proposal": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted]),
    response: z.union([
      z.object({ proposal: binding.nullable(), refusal: z.string().optional() }),
      z.object({ refusal: z.string() }),
    ]),
  },
  "inf:panel-thread:confirm": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted.extend({ proposalId: name })]),
    response: bindingResult,
  },
  "inf:panel-thread:cancel": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted.extend({ proposalId: name })]),
    response: z.object({ changed: z.boolean() }),
  },
  "inf:panel-thread:revoke": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted.extend({ bindingId: name })]),
    response: z.object({ changed: z.boolean() }),
  },
  "inf:panel-thread:open": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.strictObject({ panel: name, view: name, card: name })]),
    response: z.union([z.object({ mount: name }), z.object({ refusal: z.string() })]),
  },
  "inf:panel-thread:close": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([name]),
    response: okSchema,
  },
  "inf:panel-thread:read": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted]),
    response: z.union([
      z.object({ bindingId: name, thread: cardThreadSchema }),
      z.object({ refusal: z.string() }),
    ]),
  },
  "inf:panel-thread:status": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted.extend({ bindingId: name, requestId: name })]),
    response: z.union([z.object({ delivery }), z.object({ refusal: z.string() })]),
  },
  "inf:panel-thread:release": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([mounted.extend({ bindingId: name, requestId: name })]),
    response: z.union([
      z.object({ delivery }),
      z.object({ released: z.literal(true) }),
      z.object({ refusal: z.string() }),
    ]),
  },
  "inf:panel-thread:recover-draft": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([z.strictObject({ cardId: name, requestId: name })]),
    response: z.union([
      z.object({ delivery }),
      z.object({ released: z.literal(true) }),
      z.object({ refusal: z.string() }),
    ]),
  },
  "inf:panel-thread:send": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([
      mounted.extend({
        requestId: z.string().min(1).max(128),
        bindingId: name,
        row: panelThreadRowSchema,
        words: z.string().max(CARD_REPLY_MAX_CHARS),
      }),
    ]),
    response: z.union([
      z.object({ ok: z.literal(true), delivery }),
      z.object({ ok: z.literal(false), reason: z.string() }),
    ]),
  },
} as const satisfies Record<string, ChannelDeclaration>;
