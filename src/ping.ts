import { pageIdValidator } from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

import { coordinate } from "./summon";

export const MAX_PING_BYTES = 512;

/** The spot a ping marks. Who sees it names its page and place as they are then. */
export const pingSpot = T.object({ page: pageIdValidator, x: coordinate, y: coordinate });
export type PingSpot = T.TypeOf<typeof pingSpot>;

/** The part of a chat line that a ping needs on the board. */
export const pingLine = T.object({
  id: T.number,
  name: T.string,
  ping: pingSpot,
  sub: T.string,
}).allowUnknownProperties();
export type PingLine = T.TypeOf<typeof pingLine>;

/** A room message carrying a ping's chat line. */
export const pingMessage = T.object({ message: pingLine, type: T.literal("chat") });
