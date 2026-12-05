import { pageIdValidator } from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

import { coordinate } from "./summon";

export const MAX_PING_BYTES = 512;
/** One ping per person in each window, so a ping stays a call and not a stream. */
export const PING_WINDOW_MS = 3000;

/** The spot a ping marks, and the named place it lies on, if any. */
export const pingSpot = T.object({
  page: pageIdValidator,
  place: T.string.optional(),
  x: coordinate,
  y: coordinate,
});
export type PingSpot = T.TypeOf<typeof pingSpot>;
