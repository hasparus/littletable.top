import type { Signal } from "@tldraw/state";
import type { TLPageId } from "tldraw";

import { atom } from "@tldraw/state";

import type { Findable } from "../../src/search-list";
import type { StoredText } from "./stored-text";

import { BoardIndex, docsFor, readDocs } from "./search-index";

/**
 * One layer's search index: what was found on each drawing, with the text
 * stored for the image it shows. An open layer fills it from its editor
 * and a listed layer from its room's list, so both search the same way.
 */
export class LayerIndex {
  /** Advances whenever results may have changed. */
  readonly version = atom("layer index version", 0);
  /** How many of the layer's images search cannot fully find yet. */
  readonly pending: Signal<number>;
  readonly #texts: StoredText;
  readonly #images = new Map<Findable["id"], string>();
  #index = new BoardIndex();

  constructor(texts: StoredText) {
    this.#texts = texts;
    this.pending = texts.pending;
  }

  /** Keeps the indexed images' text loading and indexed until the returned function is called. */
  start() {
    const stops = [this.#texts.start(), this.#texts.listen((hash) => this.#read(hash))];
    return () => {
      for (const stop of stops) stop();
    };
  }

  put(found: Findable) {
    this.#index.setText(found.id, found.page, docsFor(found));
    if (found.image === undefined) this.#images.delete(found.id);
    else this.#images.set(found.id, found.image);
    this.#index.setImageText(found.id, readDocs(found.id, this.readings(found.image ?? "")));
  }

  remove(id: Findable["id"]) {
    this.#index.remove(id);
    this.#images.delete(id);
  }

  removePage(page: TLPageId) {
    this.#index.removePage(page);
  }

  /** Replaces everything indexed with what a room listed. */
  fill(found: readonly Findable[]) {
    this.#index = new BoardIndex();
    this.#images.clear();
    for (const each of found) this.put(each);
    this.settle();
  }

  /** Ends a round of changes: asks for the indexed images' text and lets searches run again. */
  settle() {
    this.#texts.want(new Set(this.#images.values()));
    this.version.update((version) => version + 1);
  }

  readings(hash: string) {
    return this.#texts.readings(hash);
  }

  search(query: string) {
    this.version.get();
    return this.#index.search(query);
  }

  #read(hash: string) {
    for (const [id, image] of this.#images) {
      if (image === hash) this.#index.setImageText(id, readDocs(id, this.readings(hash)));
    }
    this.version.update((version) => version + 1);
  }
}
