import type { TLPageId, TLRecord, TLShapeId } from "@tldraw/tlschema";

export type ScreenshotOptions = { size: number; theme: "light" | "dark" };

export type ScreenshotSnapshot = ScreenshotOptions & {
  pageId: TLPageId;
  records: TLRecord[];
  shapeIds: TLShapeId[];
};
