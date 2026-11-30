import type { JsonObject } from "@tldraw/utils";

import {
  idValidator,
  pageIdValidator,
  type TLAsset,
  type TLAssetId,
  type TLPageId,
  type TLRecord,
} from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

import { fold, richTextWords } from "./search-text";

type Drawn = Extract<TLRecord, { typeName: "shape" }>;

const findable = T.object({
  id: idValidator<Drawn["id"]>("shape"),
  image: T.string.optional(),
  page: pageIdValidator,
  place: T.string.optional(),
  text: T.string.optional(),
});

/** What search needs from a layer whose editor is not open in this browser. */
export const searchList = T.object({
  entries: T.arrayOf(findable),
  pages: T.arrayOf(T.object({ id: pageIdValidator, index: T.indexKey, name: T.string })),
});

/**
 * What search can find on one drawing: its text, its place name, and for
 * an image the SHA-256 of its bytes, under which the text read from it is kept.
 */
export type Findable = T.TypeOf<typeof findable>;
export type SearchList = T.TypeOf<typeof searchList>;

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

function written(drawn: Drawn) {
  if (drawn.type === "bookmark" || drawn.type === "embed") return drawn.props.url;
  if (drawn.type === "frame") return drawn.props.name;
  return "richText" in drawn.props ? richTextWords(drawn.props.richText) : "";
}

function described(drawn: Drawn, asset: TLAsset | undefined) {
  if (drawn.type === "image" || drawn.type === "video") return drawn.props.altText;
  if (drawn.type !== "bookmark" || asset?.type !== "bookmark") return "";
  const { description, title } = asset.props;
  return title === "" || description === "" ? title : `${title}, ${description}`;
}

/** Returns the asset a drawing shows, if it shows one. */
export const linkedAsset = (drawn: Drawn) =>
  "assetId" in drawn.props ? drawn.props.assetId : null;

/**
 * Returns the SHA-256 of the image a drawing shows when its text can be
 * read, or null. A vector image is not read.
 */
export function readableImage(drawn: Drawn, asset: TLAsset | undefined) {
  if (drawn.type !== "image" || asset?.type !== "image") return null;
  return asset.props.mimeType === "image/svg+xml" ? null : fileHash(asset.props.src);
}

/**
 * Reads what search can find on one drawing from its record and its asset.
 * The browser's live index and the room's list both use it, so a layer
 * gives the same results open or not.
 */
export function findableOf(
  drawn: Drawn,
  page: TLPageId,
  assetOf: (id: TLAssetId) => TLAsset | undefined,
) {
  const linked = linkedAsset(drawn);
  const asset = linked === null ? undefined : assetOf(linked);
  const texts: string[] = [];
  for (const text of [described(drawn, asset), written(drawn)]) {
    if (text.trim().length === 0) continue;
    if (!texts.some((kept) => fold(kept) === fold(text))) texts.push(text);
  }
  const found: Findable = { id: drawn.id, page };
  if (texts.length > 0) found.text = texts.join("\n");
  const place = placeNameOf(drawn.meta);
  if (place !== null) found.place = place;
  const image = readableImage(drawn, asset);
  if (image !== null) found.image = image;
  return found;
}
