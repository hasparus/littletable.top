import { z } from "zod";

import type { BoardGrant } from "../room-contract";
import type { RoomMcpCalls } from "./room";
import type { ToolArguments } from "./tool-contract";

import { readCapped, sniff } from "../file-store";
import { imageDimensions } from "../image-size";
import { MAX_FILE_BYTES } from "../limits";
import { Doc } from "../ops/doc";
import { pageOf } from "./board";
import { toolError, toolJsonResult } from "./upstream/boardTools";

const MAX_ENCODED_BYTES = Math.ceil(MAX_FILE_BYTES / 3) * 4;
export const MAX_IMAGE_REQUEST_BYTES = MAX_ENCODED_BYTES + 64 * 1024;
const MAX_COORDINATE = 1e7;
const MAX_DISPLAY_SIZE = 4096;
const input = z.strictObject({
  at: z
    .object({
      x: z.number().min(-MAX_COORDINATE).max(MAX_COORDINATE),
      y: z.number().min(-MAX_COORDINATE).max(MAX_COORDINATE),
    })
    .optional(),
  base64: z.string().min(1).max(MAX_ENCODED_BYTES).optional(),
  boardId: z.string().min(1),
  name: z.string().trim().min(1).max(200).default("Image"),
  page: z.union([z.number().int().nonnegative(), z.string().min(1)]).optional(),
  url: z.url().max(4096).optional(),
  width: z.number().min(1).max(MAX_DISPLAY_SIZE).optional(),
});

export const addImageTool = {
  annotations: {
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
    readOnlyHint: false,
  },
  description:
    "Upload a raster image and place it on a board even when it is closed. Supply either a public HTTPS URL or the base64-encoded bytes of a local file, without a data URL prefix. Images use the board's normal file storage and quotas. The optional at point is the image's top-left in page coordinates.",
  inputSchema: {
    additionalProperties: false,
    properties: {
      at: {
        properties: { x: { type: "number" }, y: { type: "number" } },
        required: ["x", "y"],
        type: "object",
      },
      base64: { type: "string" },
      boardId: { type: "string" },
      name: { type: "string" },
      page: { type: ["string", "integer"] },
      url: { type: "string" },
      width: { type: "number" },
    },
    required: ["boardId"],
    type: "object",
  },
  name: "add_image",
  title: "Add an image",
};

export function parseImageInput(value: ToolArguments) {
  const parsed = input.parse(value);
  if ((parsed.base64 === undefined) === (parsed.url === undefined)) {
    throw new Error("Supply exactly one image source: url or base64.");
  }
  return parsed;
}

function publicImageUrl(href: string) {
  const url = new URL(href);
  const host = url.hostname.toLowerCase().replace(/\.$/u, "");
  // WARNING: Recheck the HTTPS hostname on every redirect before fetching it.
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/u.test(host) ||
    /\.(?:localhost|local|internal|test|invalid|example|onion|lan|home|arpa)$/u.test(host)
  ) {
    throw new Error("Image links must use a public HTTPS hostname.");
  }
  return url;
}

async function imageBytes(request: ReturnType<typeof parseImageInput>) {
  if (request.base64 !== undefined) {
    let decoded: string;
    try {
      decoded = atob(request.base64);
    } catch {
      throw new Error("Image bytes must be valid base64.");
    }
    if (decoded.length > MAX_FILE_BYTES) throw new Error("The image is too large.");
    return Uint8Array.from(decoded, (byte) => byte.codePointAt(0)!).buffer;
  }

  let url = publicImageUrl(request.url!);
  const signal = AbortSignal.timeout(10_000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url.href, { redirect: "manual", signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("Location");
      if (location === null) break;
      url = publicImageUrl(new URL(location, url).href);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("The image server refused the download.");
    }
    const bytes = await readCapped(response.body, {
      declared: Number(response.headers.get("Content-Length") ?? 0),
      max: MAX_FILE_BYTES,
    });
    if (bytes === "too-large") throw new Error("The image is too large.");
    return bytes;
  }
  throw new Error("The image link redirected too many times.");
}

export async function addImage(
  room: RoomMcpCalls,
  grant: BoardGrant,
  account: string,
  request: ReturnType<typeof parseImageInput>,
  boardNotFound: string,
) {
  if (grant.access !== "write")
    return toolError("This assistant has read-only access to the board.");
  const initial = await room.readDocument(grant, { scope: "document" });
  if (initial === "revoked") return toolError(boardNotFound);
  const page = pageOf(new Doc(initial.records), request.page);
  if ("error" in page) return toolError(page.error);

  let body: ArrayBuffer;
  try {
    body = await imageBytes(request);
  } catch (error) {
    if (
      error instanceof TypeError ||
      (error instanceof DOMException && error.name === "TimeoutError")
    ) {
      return toolError("Could not download the image.");
    }
    throw error;
  }
  const bytes = new Uint8Array(body);
  const mimeType = sniff(bytes);
  const dimensions = imageDimensions(bytes);
  if (!mimeType || mimeType === "image/svg+xml" || dimensions === null) {
    return toolError("Use a readable PNG, JPEG, GIF, WebP, or AVIF image.");
  }

  const scale = Math.min(
    (request.width ?? dimensions.width) / dimensions.width,
    MAX_DISPLAY_SIZE / Math.max(dimensions.width, dimensions.height),
  );
  const placed = await room.placeAssistantImage(grant, account, body, {
    pageId: page.id,
    name: request.name,
    width: dimensions.width,
    height: dimensions.height,
    x: request.at?.x ?? 0,
    y: request.at?.y ?? 0,
    w: Math.max(1, dimensions.width * scale),
    h: Math.max(1, dimensions.height * scale),
  });
  if (placed === "revoked") return toolError(boardNotFound);
  if (placed === "read-only") return toolError("This assistant has read-only access to the board.");
  if (placed.kind === "placed") return toolJsonResult(placed.image);
  if (placed.reason === "page-missing") return toolError("The target page was removed.");
  return toolError(`The board refused the image placement (${placed.reason}).`);
}
