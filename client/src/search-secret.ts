import type { Signal } from "@tldraw/state";
import type { TLPageId } from "tldraw";

import { atom } from "@tldraw/state";

import type { PassKeeper } from "./bootstrap";
import type { Place } from "./places";
import type { ListedLayer } from "./search-layer";
import type { StoredText } from "./stored-text";

import { type SearchList, searchList } from "../../src/search-list";
import { LayerIndex } from "./layer-index";

const EMPTY: SearchList = { entries: [], pages: [] };

/**
 * The secret layer as search reads it while that layer is not open: its
 * text and places, fetched when asked, with no socket and no editor.
 */
export class SecretList implements ListedLayer {
  readonly open = false;
  readonly pending: Signal<number>;
  readonly secret = true;
  readonly state = atom<"failed" | "loading" | "ready">("secret search state", "loading");
  readonly #keeper: Pick<PassKeeper, "request">;
  readonly #layer: LayerIndex;
  #list = EMPTY;
  #run = 0;

  constructor(keeper: Pick<PassKeeper, "request">, texts: StoredText) {
    this.#keeper = keeper;
    this.#layer = new LayerIndex(texts);
    this.pending = this.#layer.pending;
  }

  async #refresh() {
    const run = ++this.#run;
    this.state.set("loading");
    try {
      const response = await this.#keeper.request("/search");
      if (!response.ok) throw new Error(`status ${response.status}`);
      const list = searchList.validate(await response.json());
      if (run !== this.#run) return;
      this.#list = list;
      this.#layer.fill(list.entries);
      this.state.set("ready");
    } catch (error) {
      console.warn("board: could not search the secret layer", error);
      if (run === this.#run) this.state.set("failed");
    }
  }

  /** Fetches the list afresh, as it is only as current as its last fetch, and loads its images' text meanwhile. */
  watch() {
    const stop = this.#layer.start();
    void this.#refresh();
    return () => {
      this.#run++;
      stop();
    };
  }

  search(query: string) {
    return this.#layer.search(query);
  }

  places() {
    this.#layer.version.get();
    const indexOf = new Map(this.#list.pages.map((page) => [page.id, page.index]));
    return this.#list.entries.flatMap(({ id, page, place }) => {
      const pageIndex = indexOf.get(page);
      const found: Place[] =
        place === undefined || pageIndex === undefined
          ? []
          : [{ id, name: place, page, pageIndex }];
      return found;
    });
  }

  pageName(page: TLPageId) {
    this.#layer.version.get();
    const { pages } = this.#list;
    return pages.length > 1 ? (pages.find(({ id }) => id === page)?.name ?? null) : null;
  }
}
