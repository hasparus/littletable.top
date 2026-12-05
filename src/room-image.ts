import type { TLImageShape, TLPageId } from "@tldraw/tlschema";

import { AssetRecordType, createShapeId } from "@tldraw/tlschema";
import { getIndexAbove } from "@tldraw/utils";

import type { FileLedger, FileRefusal } from "./file-store";
import type { CommitOutcome, DocumentDiff } from "./room-contract";
import type { RoomDocument } from "./room-document";

import { boardFilePath, isFileRefusal } from "./file-store";

export type ImagePlacement = {
  pageId: TLPageId;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type PlacedImage = Pick<ImagePlacement, "pageId" | "x" | "y" | "w" | "h"> & {
  assetId: ReturnType<typeof AssetRecordType.createId>;
  shapeId: TLImageShape["id"];
};

export type ImagePlacementResult =
  | { kind: "placed"; image: PlacedImage }
  | { kind: "refused"; reason: FileRefusal | "page-missing" | "invalid" };

export async function storeAndPlaceImage(
  files: FileLedger,
  document: RoomDocument,
  board: string,
  account: string,
  body: ArrayBuffer,
  placement: ImagePlacement,
  commit: (diff: DocumentDiff) => Promise<CommitOutcome | "revoked">,
) {
  const { pageId, name, width, height, x, y, w, h } = placement;
  const { clock, records } = document.read("document");
  if (!records.some((record) => record.id === pageId)) {
    return { kind: "refused", reason: "page-missing" } satisfies ImagePlacementResult;
  }

  const savedAssetSources = new Set(
    records.flatMap((record) =>
      record.typeName === "asset" && record.type === "image" && record.props.src
        ? [record.props.src]
        : [],
    ),
  );
  await files.recoverStagedFiles(board, savedAssetSources);
  const upload = await files.store(board, account, body, { staged: true });
  if (isFileRefusal(upload))
    return { kind: "refused", reason: upload } satisfies ImagePlacementResult;

  const source = boardFilePath(board, upload.hash);
  const assetId = AssetRecordType.createId(upload.hash);
  const prior = records.find((record) => record.id === assetId);
  let retained = false;
  try {
    const shapeId = createShapeId();
    let highest: TLImageShape["index"] | null = null;
    for (const record of records) {
      if (
        record.typeName === "shape" &&
        record.parentId === pageId &&
        (highest === null || record.index > highest)
      ) {
        highest = record.index;
      }
    }
    const image: TLImageShape = {
      id: shapeId,
      index: getIndexAbove(highest),
      isLocked: false,
      meta: {},
      opacity: 1,
      parentId: pageId,
      props: {
        altText: "",
        assetId,
        crop: null,
        flipX: false,
        flipY: false,
        h,
        playing: true,
        url: "",
        w,
      },
      rotation: 0,
      type: "image",
      typeName: "shape",
      x,
      y,
    };
    const puts = prior
      ? [image]
      : [
          AssetRecordType.create({
            id: assetId,
            props: {
              h: height,
              isAnimated: upload.type === "image/gif",
              mimeType: upload.type,
              name,
              src: source,
              w: width,
            },
            type: "image",
          }),
          image,
        ];
    const result = await commit({
      absent: prior ? [shapeId] : [assetId, shapeId],
      puts,
      removes: [],
      since: clock,
      unchanged: [pageId],
    });
    if (result === "revoked") return result;
    retained = result.kind === "committed";
    return retained
      ? ({
          kind: "placed",
          image: { assetId, pageId, shapeId, x, y, w, h },
        } satisfies ImagePlacementResult)
      : ({ kind: "refused", reason: "invalid" } satisfies ImagePlacementResult);
  } finally {
    if (!upload.duplicate) {
      if (retained || savedAssetSources.has(source)) files.keepStagedFile(upload.hash);
      else await files.discardStagedFile(board, upload.hash);
    }
  }
}
