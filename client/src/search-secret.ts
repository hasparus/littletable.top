import { atom, type TLPageId } from "tldraw";

import type { TextResult } from "../../src/text-result";
import type { PassKeeper } from "./bootstrap";
import type { Place } from "./places";
import type { SearchLayer } from "./search-layers";

import { type SearchList, searchList } from "../../src/search-list";
import { docsFor, readDocs } from "./search-board";
import { BoardIndex } from "./search-index";
import { StoredText } from "./stored-text";

const EMPTY: SearchList = { entries: [], pages: [] };

/**
 * The secret layer as search reads it while that layer is not open: its
 * text and places, fetched when asked, with no socket and no editor.
 */
export class SecretList implements SearchLayer {
  readonly open = null;
  readonly pending;
  readonly secret = true;
  readonly state = atom<"failed" | "loading" | "ready">("secret search state", "loading");
  readonly #keeper: PassKeeper;
  readonly #texts: StoredText;
  readonly #readings = new Map<string, TextResult[]>();
  readonly #version = atom("secret search version", 0);
  #index = new BoardIndex();
  #list = EMPTY;
  #run = 0;

  constructor(keeper: PassKeeper) {
    this.#keeper = keeper;
    this.#texts = new StoredText({
      engines: [],
      found: (hash, readings) => this.#read(hash, readings),
      request: (path) => keeper.request(`/files${path}`),
    });
    this.pending = this.#texts.pending;
  }

  #read(hash: string, readings: TextResult[]) {
    this.#readings.set(hash, readings);
    for (const { id, image, page } of this.#list.entries) {
      if (image === hash) this.#index.setImageText(id, readDocs(id, page, readings));
    }
    this.#version.update((version) => version + 1);
  }

  #show(list: SearchList) {
    const index = new BoardIndex();
    index.load(
      list.entries.map((entry) => ({
        id: entry.id,
        own: docsFor(entry),
        page: entry.page,
        read: readDocs(entry.id, entry.page, this.#readings.get(entry.image ?? "") ?? []),
      })),
    );
    this.#index = index;
    this.#list = list;
    this.#version.update((version) => version + 1);
    this.#texts.watch(new Set(list.entries.flatMap((entry) => entry.image ?? [])));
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
    this.#texts.start();
    void this.#refresh();
    return () => {
      this.#run++;
      this.#texts.stop();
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
