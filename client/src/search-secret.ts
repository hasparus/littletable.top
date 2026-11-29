import { atom, type TLPageId } from "tldraw";

import type { SearchList } from "../../src/search-list";
import type { TextListing, TextResult } from "../../src/text-result";
import type { PassKeeper } from "./bootstrap";
import type { Place } from "./places";

import { docsFor, readDocs } from "./search-board";
import { BoardIndex } from "./search-index";

const EMPTY: SearchList = { entries: [], pages: [] };

/**
 * The secret layer as search reads it while that layer is not open: its
 * text and places, fetched when asked, with no socket and no editor.
 */
export class SecretList {
  /** Advances whenever the results or places may have changed. */
  readonly version = atom("secret search version", 0);
  readonly state = atom<"failed" | "loading" | "ready">("secret search state", "loading");
  readonly #keeper: PassKeeper;
  readonly #readings = new Map<string, Map<string, TextResult>>();
  #index = new BoardIndex();
  #list = EMPTY;
  #run = 0;

  constructor(keeper: PassKeeper) {
    this.#keeper = keeper;
  }

  async #get(path: string) {
    const response = await fetch(`${this.#keeper.room}${path}`, {
      headers: { Authorization: `Bearer ${await this.#keeper.pass()}` },
    });
    if (!response.ok) throw new Error(`${path}: status ${response.status}`);
    return response.json();
  }

  async #readImages(list: SearchList) {
    const images = new Set(list.entries.flatMap((entry) => entry.image ?? []));
    if (images.size === 0) return;
    const listing: TextListing = await this.#get("/files/text");
    const wanted = listing.stored.filter(({ hash }) => images.has(hash));
    await Promise.all(
      wanted.map(async ({ engine, hash }) => {
        if (this.#readings.get(hash)?.has(engine) === true) return;
        const reading: TextResult = await this.#get(`/files/${hash}/text/${engine}`);
        const read = this.#readings.get(hash) ?? new Map<string, TextResult>();
        this.#readings.set(hash, read.set(engine, reading));
      }),
    );
  }

  #show(list: SearchList) {
    const index = new BoardIndex();
    index.load(
      list.entries.flatMap((entry) => [
        ...docsFor(entry.id, entry.page, entry),
        ...readDocs(entry.id, entry.page, [
          ...(this.#readings.get(entry.image ?? "")?.values() ?? []),
        ]),
      ]),
    );
    this.#index = index;
    this.#list = list;
    this.version.update((version) => version + 1);
  }

  /** Fetches the layer's list again. A newer call replaces an older one still under way. */
  async refresh() {
    const run = ++this.#run;
    this.state.set("loading");
    try {
      const list: SearchList = await this.#get("/search");
      if (run !== this.#run) return;
      this.#show(list);
      await this.#readImages(list);
      if (run !== this.#run) return;
      this.#show(list);
      this.state.set("ready");
    } catch (error) {
      console.warn("board: could not search the secret layer", error);
      if (run === this.#run) this.state.set("failed");
    }
  }

  search(query: string) {
    this.version.get();
    return this.#index.search(query);
  }

  places() {
    this.version.get();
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
    this.version.get();
    const { pages } = this.#list;
    return pages.length > 1 ? (pages.find(({ id }) => id === page)?.name ?? null) : null;
  }
}
