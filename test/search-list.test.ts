import type { TLPageId, TLParentId, TLRecord } from "@tldraw/tlschema";
import type { IndexKey } from "@tldraw/utils";

import { describe, expect, it } from "vitest";

import { noteRecord, toRichText, toShapeId } from "../src/ops/records";
import { searchListOf } from "../src/room-document";

const PAGE = "page:crypt" as TLPageId;
const HASH = "ab".repeat(32);

const page = { id: PAGE, index: "a1", meta: {}, name: "Crypt", typeName: "page" } as TLRecord;

const base = (key: string, parentId: TLParentId = PAGE) => ({
  id: toShapeId(key),
  index: "a1" as IndexKey,
  isLocked: false,
  meta: {},
  opacity: 1,
  parentId,
  rotation: 0,
  typeName: "shape" as const,
  x: 0,
  y: 0,
});

const note = (key: string, text: string, parentId?: TLParentId) =>
  noteRecord(
    {
      id: toShapeId(key),
      index: "a1" as IndexKey,
      meta: {},
      parentId: parentId ?? PAGE,
      x: 0,
      y: 0,
    },
    {
      color: "yellow",
      font: "draw",
      fontSizeAdjustment: 0,
      growY: 0,
      richText: toRichText(text),
      size: "m",
    },
  );

const texts = (records: TLRecord[]) =>
  Object.fromEntries(searchListOf([page, ...records]).entries.map((entry) => [entry.id, entry]));

describe("what search finds in a document's records", () => {
  it("lists a note inside a frame under the frame's page, beside the frame's name", () => {
    const frame = {
      ...base("vault"),
      props: { color: "black", h: 300, name: "Vault", w: 400 },
      type: "frame",
    } as TLRecord;
    const found = texts([frame, note("gold", "Gold under the altar", toShapeId("vault"))]);
    expect(found[toShapeId("vault")]).toMatchObject({ page: PAGE, text: "Vault" });
    expect(found[toShapeId("gold")]).toMatchObject({ page: PAGE, text: "Gold under the altar" });
  });

  const bookmarkOf = (title: string, description: string) => {
    const asset = {
      id: "asset:rules",
      meta: {},
      props: { description, favicon: "", image: "", src: "https://rules.example/srd", title },
      type: "bookmark",
      typeName: "asset",
    } as TLRecord;
    const bookmark = {
      ...base("rules"),
      props: { assetId: "asset:rules", h: 320, url: "https://rules.example/srd", w: 300 },
      type: "bookmark",
    } as TLRecord;
    return texts([asset, bookmark])[toShapeId("rules")]?.text;
  };

  it("finds a bookmark by its address and by its page's title and description", () => {
    expect(bookmarkOf("System Reference", "Core rulebook")).toBe(
      "System Reference, Core rulebook\nhttps://rules.example/srd",
    );
  });

  it("finds a bookmark whose page has no title by its address alone", () => {
    expect(bookmarkOf("", "Core rulebook")).toBe("https://rules.example/srd");
  });

  const imageOf = (mimeType: string) => {
    const asset = {
      id: "asset:map",
      meta: {},
      props: {
        h: 10,
        isAnimated: false,
        mimeType,
        name: "map",
        src: `/rooms/b/files/${HASH}`,
        w: 10,
      },
      type: "image",
      typeName: "asset",
    } as TLRecord;
    const image = {
      ...base("map"),
      props: {
        altText: "Harbour map",
        assetId: "asset:map",
        crop: null,
        flipX: false,
        flipY: false,
        h: 10,
        playing: true,
        url: "https://elsewhere.example",
        w: 10,
      },
      type: "image",
    } as TLRecord;
    return texts([asset, image])[toShapeId("map")];
  };

  it("gives an image its description and the hash its read text is kept under, not its link", () => {
    expect(imageOf("image/png")).toEqual({
      id: toShapeId("map"),
      image: HASH,
      page: PAGE,
      text: "Harbour map",
    });
  });

  it("gives a vector image no hash, as nothing reads its text", () => {
    expect(imageOf("image/svg+xml")).toEqual({
      id: toShapeId("map"),
      page: PAGE,
      text: "Harbour map",
    });
  });

  it("leaves out a drawing with nothing to find and one cut off from every page", () => {
    const orphan = note("lost", "Nobody sees this", toShapeId("gone"));
    expect(Object.keys(texts([note("blank", ""), orphan]))).toEqual([]);
  });
});
