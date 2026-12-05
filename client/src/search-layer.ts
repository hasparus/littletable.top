import type { Signal } from "@tldraw/state";
import type { Editor, TLPageId } from "tldraw";

import type { Place } from "./places";
import type { Hit } from "./search-index";

type Searched = {
  /** How many of the layer's images search cannot fully find yet. */
  readonly pending: Signal<number>;
  readonly secret: boolean;
  pageName: (page: TLPageId) => string | null;
  places: () => Place[];
  search: (query: string) => Hit[];
  /** Brings the layer up to date and keeps it so until the returned function is called. */
  watch: () => () => void;
};

/** A layer whose editor is open in this browser. */
export type OpenLayer = Searched & { readonly editor: Editor; readonly open: true };

/** A layer search reads from its room's list, with where the fetch of that list stands. */
export type ListedLayer = Searched & {
  readonly open: false;
  readonly state: Signal<"failed" | "loading" | "ready">;
};

/** One layer of the board as search reads it: open in this browser, or only listed by its room. */
export type SearchLayer = ListedLayer | OpenLayer;

/** A result or place that search chose, to show once its layer is in front. */
export type Jump = { secret: boolean } & ({ hit: Hit } | { place: Place["id"] });
