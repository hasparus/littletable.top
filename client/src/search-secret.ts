import type { TLPageId } from "tldraw";

import { atom } from "@tldraw/state";

import type { PassKeeper } from "./bootstrap";
import type { Place } from "./places";
import type { SearchLayer } from "./search-layer";
import type { StoredText } from "./stored-text";

import { type SearchList, searchList } from "../../src/search-list";
import { BoardIndex, docsFor, readDocs } from "./search-index";

const EMPTY: SearchList = { entries: [], pages: [] };

/**
 * The secret layer as search reads it while that layer is not open: its
 * text and places, fetched when asked, with no socket and no editor.
 */
export class SecretList implements SearchLayer {
  readonly editor = null;
  readonly pending;
  readonly secret = true;
  readonly state = atom<"failed" | "loading" | "ready">("secret search state", "loading");
  readonly #keeper: Pick<PassKeeper, "request">;
  readonly #texts: StoredText;
  readonly #version = atom("secret search version", 0);
  #index = new BoardIndex();
  #list = EMPTY;
  #run = 0;

  constructor(keeper: Pick<PassKeeper, "request">, texts: StoredText) {
    this.#keeper = keeper;
    this.#texts = texts;
    this.pending = texts.pending;
  }

  #read(hash: string) {
    for (const { id, image, page } of this.#list.entries) {
      if (image !== hash) continue;
      this.#index.setImageText(id, readDocs(id, page, this.#texts.readings(hash)));
    }
    this.#version.update((version) => version + 1);
  }

  #show(list: SearchList) {
    const index = new BoardIndex();
    for (const entry of list.entries) index.setText(entry.id, entry.page, docsFor(entry));
    this.#index = index;
    this.#list = list;
    const images = new Set(list.entries.flatMap((entry) => entry.image ?? []));
    for (const hash of images) this.#read(hash);
    this.#texts.watch(images);
    this.#version.update((version) => version + 1);
  }

  async #refresh() {
    const run = ++this.#run;
    this.state.set("loading");
    try {
      const response = await this.#keeper.request("/search");
      if (!response.ok) throw new Error(`status ${response.status}`);
      const list = searchList.validate(await response.json());
      if (run !== this.#run) return;
      this.#show(list);
      this.state.set("ready");
    } catch (error) {
      console.warn("board: could not search the secret layer", error);
      if (run === this.#run) this.state.set("failed");
    }
  }

  /** Fetches the list afresh, as it is only as current as its last fetch, and loads its images' text meanwhile. */
  watch() {
    const stops = [this.#texts.start(), this.#texts.listen((hash) => this.#read(hash))];
    void this.#refresh();
    return () => {
      this.#run++;
      for (const stop of stops) stop();
    };
  }

  search(query: string) {
    this.#version.get();
    return this.#index.search(query);
  }

  places() {
    this.#version.get();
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
    this.#version.get();
    const { pages } = this.#list;
    return pages.length > 1 ? (pages.find(({ id }) => id === page)?.name ?? null) : null;
  }
}
