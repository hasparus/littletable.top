import {
  atom,
  type Editor,
  type RecordsDiff,
  type TLAssetId,
  type TLPageId,
  type TLRecord,
  type TLShape,
  type TLShapeId,
} from "tldraw";

import type { SearchLayer } from "./search-layer";
import type { StoredText } from "./stored-text";

import { fileHash, findableOf, linkedAsset } from "../../src/search-list";
import { fold } from "../../src/search-text";
import { imageQuadToPage } from "./image-quad";
import { placesOn } from "./places";
import { BoardIndex, docsFor, type Hit, type Point, readDocs } from "./search-index";

const SETTLE_MS = 250;

const tokens = (text: string) =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Page-space polygon. If a crop hides the OCR match, the polygon is the whole image. */
export type Found = { hidden: boolean; polygon: Point[] };

function whenIdle(run: (left: () => number) => void): () => void {
  if ("requestIdleCallback" in globalThis) {
    const handle = requestIdleCallback((deadline) => run(() => deadline.timeRemaining()), {
      timeout: 2000,
    });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(() => {
    const end = performance.now() + 8;
    run(() => end - performance.now());
  }, 50);
  return () => clearTimeout(handle);
}

const MIN_SLICE = 25;

/** Maintains a browser-local search index for every page of the board. */
export class BoardSearch implements SearchLayer {
  /** Advances whenever the index catches up, so an open result list can refresh. */
  readonly version = atom("board search version", 0);
  readonly editor: Editor;
  readonly pending;
  readonly secret: boolean;
  readonly #texts: StoredText;
  readonly #index = new BoardIndex();
  readonly #changed = new Set<TLShapeId>();
  readonly #moved = new Set<TLShapeId>();
  readonly #gonePages = new Set<TLPageId>();
  readonly #changedAssets = new Set<TLAssetId>();
  readonly #shapesOfAsset = new Map<TLAssetId, Set<TLShapeId>>();
  readonly #imageOf = new Map<TLShapeId, string>();
  #watching = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #cancelIdle: (() => void) | null = null;

  constructor(editor: Editor, { secret, texts }: { secret: boolean; texts: StoredText }) {
    this.editor = editor;
    this.secret = secret;
    this.#texts = texts;
    this.pending = texts.pending;
  }

  /** Starts following the board and loading its images' text. The returned function stops both. */
  start() {
    const stops = [
      this.editor.store.listen(({ changes }) => this.#note(changes), { scope: "document" }),
      this.#texts.listen((hash) => this.#read(hash)),
      this.#texts.start(),
    ];
    for (const page of this.editor.getPages()) {
      for (const id of this.editor.getPageShapeIds(page)) this.#changed.add(id);
    }
    this.#warm();
    return () => {
      for (const stop of stops) stop();
      if (this.#timer !== null) clearTimeout(this.#timer);
      this.#timer = null;
      this.#cancelIdle?.();
      this.#cancelIdle = null;
    };
  }

  #warm(): void {
    this.#cancelIdle = whenIdle((left) => {
      this.#catchUp(left);
      if (this.#changed.size > 0) this.#warm();
      else this.#cancelIdle = null;
    });
  }

  // WARNING: Runs on every document change, including keystrokes. Record IDs and defer indexing.
  #note(changes: RecordsDiff<TLRecord>): void {
    for (const record of Object.values(changes.added)) {
      if (record.typeName === "shape") this.#changed.add(record.id);
      else if (record.typeName === "asset") this.#changedAssets.add(record.id);
    }
    for (const [before, after] of Object.values(changes.updated)) {
      if (after.typeName === "shape" && before.typeName === "shape") {
        if (before.parentId !== after.parentId) this.#moved.add(after.id);
        else if (before.props === after.props && before.meta === after.meta) continue;
        this.#changed.add(after.id);
      } else if (after.typeName === "asset") this.#changedAssets.add(after.id);
    }
    for (const record of Object.values(changes.removed)) {
      if (record.typeName === "shape") this.#changed.add(record.id);
      else if (record.typeName === "page") this.#gonePages.add(record.id);
    }
    this.#schedule();
  }

  #schedule(): void {
    if (this.#timer !== null) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.#watching > 0) this.#catchUp();
      else if (this.#cancelIdle === null) this.#warm();
    }, SETTLE_MS);
  }

  #put(index: BoardIndex, shape: TLShape): void {
    const page = this.editor.getAncestorPageId(shape);
    if (page === undefined) {
      this.#forget(index, shape.id);
      return;
    }
    const found = findableOf(shape, page, (id) => this.editor.getAsset(id));
    index.setText(shape.id, page, docsFor(found));
    const asset = linkedAsset(shape);
    if (asset !== null) {
      const shapes = this.#shapesOfAsset.get(asset) ?? new Set();
      shapes.add(shape.id);
      this.#shapesOfAsset.set(asset, shapes);
    }
    if (found.image === undefined) this.#imageOf.delete(shape.id);
    else this.#imageOf.set(shape.id, found.image);
    const readings = this.#texts.readings(found.image ?? "");
    index.setImageText(shape.id, readDocs(shape.id, page, readings));
  }

  #forget(index: BoardIndex, id: TLShapeId) {
    index.remove(id);
    this.#imageOf.delete(id);
  }

  #read(hash: string) {
    for (const [id, image] of this.#imageOf) {
      const page = image === hash ? this.editor.getAncestorPageId(id) : undefined;
      if (page === undefined) continue;
      this.#index.setImageText(id, readDocs(id, page, this.#texts.readings(hash)));
    }
    this.version.update((version) => version + 1);
  }

  #descendants(id: TLShapeId): TLShapeId[] {
    return this.editor
      .getSortedChildIdsForParent(id)
      .flatMap((child) => [child, ...this.#descendants(child)]);
  }

  #catchUp(left: () => number = () => Infinity): void {
    const index = this.#index;
    const work = this.#changed.size + this.#moved.size + this.#gonePages.size;
    if (work + this.#changedAssets.size === 0) return;
    const started = performance.now();
    for (const page of this.#gonePages) index.removePage(page);
    for (const id of this.#moved) {
      this.#changed.add(id);
      for (const child of this.#descendants(id)) this.#changed.add(child);
    }
    for (const asset of this.#changedAssets) {
      for (const id of this.#shapesOfAsset.get(asset) ?? []) this.#changed.add(id);
    }
    this.#moved.clear();
    this.#changedAssets.clear();
    let done = 0;
    for (const id of this.#changed) {
      if (done >= MIN_SLICE && left() <= 1) break;
      const shape = this.editor.getShape(id);
      if (shape === undefined) this.#forget(index, id);
      else this.#put(index, shape);
      this.#changed.delete(id);
      done++;
    }
    this.#gonePages.clear();
    this.#texts.watch(new Set(this.#imageOf.values()));
    performance.measure("board-search:update", { start: started });
    this.version.update((version) => version + 1);
  }

  /** Finishes indexing immediately and keeps the index current until the returned function is called. */
  watch(): () => void {
    this.#catchUp();
    this.#watching++;
    return () => {
      this.#watching--;
    };
  }

  search(query: string): Hit[] {
    this.version.get();
    return this.#index.search(query);
  }

  places() {
    return placesOn(this.editor);
  }

  pageName(page: TLPageId) {
    return this.editor.getPages().length > 1 ? (this.editor.getPage(page)?.name ?? null) : null;
  }

  /** Returns the current outline of the matched shape or OCR words, or null if the shape is gone. */
  regionOf(hit: Pick<Hit, "doc" | "terms">): Found | null {
    const { doc } = hit;
    const shape = this.editor.getShape(doc.shape);
    if (shape === undefined) return null;
    const transform = this.editor.getShapePageTransform(shape);
    const outline = transform.applyToPoints(this.editor.getShapeGeometry(shape).bounds.corners);
    if (doc.region === undefined || shape.type !== "image")
      return { hidden: false, polygon: outline };
    const asset = this.editor.getAsset(shape.props.assetId ?? ("" as TLAssetId));
    if (asset?.type !== "image") return { hidden: false, polygon: outline };
    const matched = (doc.words ?? []).filter((word) =>
      tokens(word.text).some((token) => hit.terms.includes(token)),
    );
    const regions = matched.length > 0 ? matched.map((word) => word.region) : [doc.region];
    // WARNING: tldraw can round asset dimensions. Use the decoded size to project OCR coordinates.
    const read = this.#texts.readings(fileHash(asset.props.src) ?? "")[0]?.image;
    const size =
      read === undefined
        ? { h: asset.props.h, w: asset.props.w }
        : { h: read.height, w: read.width };
    const shown = regions.flatMap(
      (region) => imageQuadToPage(region, size, shape.props, transform) ?? [],
    );
    if (shown.length === 0) return { hidden: true, polygon: outline };
    return { hidden: false, polygon: regions.length === 1 ? shown : hull(shown) };
  }
}

const cross = (o: Point, a: Point, b: Point) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function hullHalf(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    while (out.length >= 2 && cross(out.at(-2)!, out.at(-1)!, point) <= 0) out.pop();
    out.push(point);
  }
  return out.slice(0, -1);
}

function hull(points: readonly Point[]): Point[] {
  const sorted = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  return [...hullHalf(sorted), ...hullHalf(sorted.toReversed())];
}
