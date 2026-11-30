import type { Signal } from "@tldraw/state";
import type { Editor, TLPageId } from "tldraw";

import type { Place } from "./places";
import type { Hit } from "./search-index";

/** One layer of the board as search reads it: open in this browser, or only listed by its room. */
export type SearchLayer = {
  /** The layer's editor while it is open here, and null for a layer its room only lists. */
  readonly editor: Editor | null;
  /** How many of the layer's images search cannot fully find yet. */
  readonly pending: Signal<number>;
  readonly secret: boolean;
  /** Where the fetch of a listed layer stands. An open layer has nothing to fetch. */
  readonly state?: Signal<"failed" | "loading" | "ready">;
  pageName: (page: TLPageId) => string | null;
  places: () => Place[];
  search: (query: string) => Hit[];
  /** Brings the layer up to date and keeps it so until the returned function is called. */
  watch: () => () => void;
};

/** A result or place that search chose, to show once its layer is in front. */
export type Jump = { secret: boolean } & ({ hit: Hit } | { place: Place["id"] });
