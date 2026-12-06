import { T } from "@tldraw/validate";

import { DOC_TYPE } from "./board-schema";

export const MAX_PIN_BYTES = 256;

/** The kinds of drawing a person can pin to their screen. */
export const PINNABLE: readonly string[] = [DOC_TYPE, "embed"];

/** Asks the room to pin one drawing on everyone else's screen. */
export const pinRequest = T.object({ id: T.string });
export const pinMessage = T.object({ id: T.string, type: T.literal("pin") });
