import type { TLPageId, TLRecord } from "@tldraw/tlschema";
import type { IndexKey, JsonObject } from "@tldraw/utils";

import { T } from "@tldraw/validate";

import { fold, richTextWords } from "../client/src/search-text";

type Drawn = Extract<TLRecord, { typeName: "shape" }>;

/** One thing search can find on a layer: its own text, its place name, or an image whose text was read. */
export type Findable = {
  id: Drawn["id"];
  /** SHA-256 of the image's bytes, for looking up the text read from it. */
  image?: string;
  page: TLPageId;
  place?: string;
  text?: string;
};

/** What search needs from a layer whose editor is not open in this browser. */
export type SearchList = {
  entries: Findable[];
  pages: { id: TLPageId; index: IndexKey; name: string }[];
};

export const PLACE_KEY = "place";

/** Returns the name kept in a record's meta when it is a place, or null. */
export function placeNameOf(meta: JsonObject) {
  const name = meta[PLACE_KEY];
  return T.string.isValid(name) && name.length > 0 ? name : null;
}

const HASH_IN_SRC = /\/files\/([0-9a-f]{64})$/u;

/** Returns the image bytes' SHA-256 from a board file URL, or null for other sources. */
export const fileHash = (src: string | null) =>
  src === null ? null : (HASH_IN_SRC.exec(src)?.[1] ?? null);

function textOf({ props }: Drawn) {
  const own =
    "richText" in props ? richTextWords(props.richText) : "name" in props ? props.name : "";
  const texts: string[] = [];
  for (const text of ["altText" in props ? props.altText : "", own]) {
    if (text.trim().length === 0) continue;
    if (!texts.some((kept) => fold(kept) === fold(text))) texts.push(text);
  }
  return texts.join("\n");
}

/** Lists what search can find in a document, from its records alone. */
export function searchListOf(records: readonly TLRecord[]) {
  const byId = new Map<string, TLRecord>(records.map((record) => [record.id, record]));
  const pageOf = (drawn: Drawn) => {
    let parent = byId.get(drawn.parentId);
    for (let depth = 0; parent?.typeName === "shape" && depth < 1000; depth++) {
      parent = byId.get(parent.parentId);
    }
    return parent?.typeName === "page" ? parent.id : null;
  };
  const list: SearchList = { entries: [], pages: [] };
  for (const record of records) {
    if (record.typeName === "page") {
      list.pages.push({ id: record.id, index: record.index, name: record.name });
    }
    if (record.typeName !== "shape") continue;
    const page = pageOf(record);
    if (page === null) continue;
    const entry: Findable = { id: record.id, page };
    const text = textOf(record);
    if (text.length > 0) entry.text = text;
    const place = placeNameOf(record.meta);
    if (place !== null) entry.place = place;
    const asset =
      record.type === "image" && record.props.assetId !== null
        ? byId.get(record.props.assetId)
        : undefined;
    const image = asset?.typeName === "asset" ? fileHash(asset.props.src) : null;
    if (image !== null) entry.image = image;
    if (entry.text !== undefined || place !== null || image !== null) list.entries.push(entry);
  }
  return list;
}
