export const THUMBNAIL_WIDTH = 640;
export const THUMBNAIL_HEIGHT = 360;
export const THUMBNAIL_MAX_BYTES = 200_000;
export const THUMBNAIL_INTERVAL_MS = 5 * 60_000;
export const THUMBNAIL_DAILY_LIMIT = 8;
export const THUMBNAIL_DAY_MS = 24 * 60 * 60_000;

export type ThumbnailType = "image/png" | "image/webp";

export function isThumbnailType(type: string | null): type is ThumbnailType {
  return type === "image/webp" || type === "image/png";
}

/** Allows the full RGBA canvas plus PNG filtering and container overhead. */
export const thumbnailByteLimit = (type: ThumbnailType) =>
  type === "image/png" ? 960_000 : THUMBNAIL_MAX_BYTES;

export const thumbnailUrl = (id: string) => `/api/boards/${id}/thumbnail`;
