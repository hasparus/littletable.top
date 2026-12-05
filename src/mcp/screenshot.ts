import type { TLPage, TLRecord } from "@tldraw/tlschema";

import { z } from "zod";

import type { Doc } from "../ops/doc";
import type { ScreenshotOptions, ScreenshotSnapshot } from "./screenshot-snapshot";
import type { ToolArguments } from "./tool-contract";
import type { PageSelector } from "./upstream/shared/mcpPageRead";

import { fileKey, IMAGE_TYPES, readCapped } from "../file-store";
import { MAX_FILE_BYTES } from "../limits";
import { readPage } from "./page-read";
import {
  CLUSTER_INFO_MAX_IDS,
  CLUSTER_SCREENSHOT_TOOL_NAME,
  parseClusterInfoInput,
  pickClusterShapes,
  toolError,
  type ToolResult,
} from "./upstream/boardTools";

const MIN_SIZE = 64;
const MAX_SIZE = 2560;
const MAX_RENDER_BYTES = 20 * 1024 * 1024;
const MAX_PNG_BYTES = 12 * 1024 * 1024;
const READY = "#mcp-screenshot-ready";
const screenshotOptions = z.object({
  size: z.number().int().min(MIN_SIZE).max(MAX_SIZE).default(MAX_SIZE),
  theme: z.enum(["light", "dark"]).default("light"),
});

export type ScreenshotRenderer = (
  boardId: string,
  snapshot: ScreenshotSnapshot,
) => Promise<{
  data: string;
  missingImages: number;
}>;

export const clusterScreenshotTool = {
  name: CLUSTER_SCREENSHOT_TOOL_NAME,
  title: "See board clusters",
  description:
    "Render one or more clusters from get_page_info into one PNG, including their relative positions, handwriting and board images. Works with the board closed. Call get_page_info first and use cluster IDs from that page.",
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    additionalProperties: false,
    properties: {
      boardId: { type: "string" },
      clusterIds: {
        description: "Cluster IDs from get_page_info on this page.",
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: CLUSTER_INFO_MAX_IDS,
      },
      page: {
        description: "Page ID or zero-based index. Defaults to the first page.",
        anyOf: [{ type: "string" }, { type: "integer", minimum: 0 }],
      },
      size: { type: "integer", minimum: MIN_SIZE, maximum: MAX_SIZE, default: MAX_SIZE },
      theme: { type: "string", enum: ["light", "dark"], default: "light" },
    },
    required: ["boardId", "clusterIds"],
    type: "object",
  },
};

export function parseClusterScreenshotInput(input: ToolArguments) {
  return { ...parseClusterInfoInput(input), ...screenshotOptions.parse(input) };
}

export async function captureClusterScreenshot(
  doc: Doc,
  page: TLPage,
  selector: PageSelector,
  clusterIds: string[],
  { boardId, size, theme }: ScreenshotOptions & { boardId: string },
  render: ScreenshotRenderer,
) {
  const read = readPage(doc, page, clusterIds);
  const picked = pickClusterShapes(read.details, clusterIds, selector);
  if (!picked.ok) return picked.result;
  const pageShapes = doc.shapesOnPage(page.id);
  const pageShapeIds = new Set<string>(pageShapes.map(({ id }) => id));
  const picturedShapes = new Set(picked.shapeIds);
  const shapeIds = pageShapes.filter(({ id }) => picturedShapes.has(id)).map(({ id }) => id);
  for (const id of pageShapeIds) {
    let parent = doc.shape(id)?.parentId;
    for (let depth = 0; parent?.startsWith("shape:") && depth < 1000; depth++) {
      if (picturedShapes.has(parent)) {
        picturedShapes.add(id);
        break;
      }
      parent = doc.shape(parent)?.parentId;
    }
  }
  const assetIds = new Set<string>();
  for (const shape of pageShapes) {
    if (picturedShapes.has(shape.id) && "assetId" in shape.props && shape.props.assetId) {
      assetIds.add(shape.props.assetId);
    }
  }
  const included = new Set(picturedShapes);
  const bindings = new Set<string>();
  const recordsOnBoard = [...doc.records()];
  for (const record of recordsOnBoard) {
    if (
      record.typeName !== "binding" ||
      !picturedShapes.has(record.fromId) ||
      !pageShapeIds.has(record.toId)
    )
      continue;
    bindings.add(record.id);
    included.add(record.toId);
  }
  for (const id of included) {
    const parent = doc.shape(id)?.parentId;
    if (parent && pageShapeIds.has(parent)) included.add(parent);
  }
  const records = recordsOnBoard.filter((record) => {
    switch (record.typeName) {
      case "document":
        return true;
      case "page":
        return record.id === page.id;
      case "shape":
        return included.has(record.id);
      case "binding":
        return bindings.has(record.id);
      case "asset":
        return assetIds.has(record.id);
      default:
        return false;
    }
  });
  try {
    const { data, missingImages } = await render(boardId, {
      pageId: page.id,
      records,
      shapeIds,
      size,
      theme,
    });
    const missing =
      missingImages > 0 ? ` ${missingImages} image asset(s) could not be rendered.` : "";
    return {
      content: [
        { type: "text", text: `Screenshot of ${page.name}.${missing}` },
        { type: "image", mimeType: "image/png", data },
      ],
    } satisfies ToolResult;
  } catch (error) {
    if (error instanceof ScreenshotTooLarge) return toolError(error.message);
    return toolError(
      "The screenshot renderer is unavailable or could not render these clusters. Try a smaller selection.",
    );
  }
}

class ScreenshotTooLarge extends Error {}

// WARNING: Keep chunks divisible by three to avoid padding in the middle of the result.
function encodeBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const chunks = [];
  const step = 24_576;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(btoa(String.fromCodePoint(...bytes.subarray(i, i + step))));
  }
  return chunks.join("");
}

export function browserScreenshotRenderer(
  browser: BrowserRun,
  boardOrigin: string,
  files?: R2Bucket,
) {
  const { origin } = new URL(boardOrigin);
  const staticAssets = `${origin}/assets/`;
  const escapedAssets = staticAssets.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  const policy = [
    "default-src 'none'",
    `base-uri ${origin}`,
    `script-src ${staticAssets}`,
    `style-src 'unsafe-inline' ${staticAssets}`,
    `font-src ${staticAssets} data:`,
    `img-src ${staticAssets} data: blob:`,
    `connect-src ${staticAssets} data: blob:`,
    "form-action 'none'",
  ].join("; ");

  return (async (boardId, snapshot) => {
    const shell = await fetch(`${origin}/mcp-render.html`, { redirect: "error" });
    if (!shell.ok) throw new Error("Renderer unavailable");
    const template = await shell.text();
    if (!template.includes("</body>") || !template.includes("<head>")) {
      throw new Error("Invalid renderer template");
    }
    let assetBytes = 0;
    const boardPath = `/rooms/${boardId}/files/`;
    const boardHash = (source: string | null) => {
      const hash = source?.startsWith(boardPath) ? source.slice(boardPath.length) : null;
      return hash && /^[a-f0-9]{64}$/u.test(hash) ? hash : null;
    };
    const hashes = new Set(
      snapshot.records.flatMap((record) => {
        if (record.typeName !== "asset" || record.type !== "image") return [];
        const hash = boardHash(record.props.src);
        return hash ? [hash] : [];
      }),
    );
    const sources = new Map(
      await Promise.all(
        [...hashes].map(async (hash) => {
          const object = await files?.get(fileKey(boardId, hash));
          if (!object) return [hash, null] as const;
          const type = object.httpMetadata?.contentType;
          if (!IMAGE_TYPES.some((allowed) => allowed === type)) {
            await object.body.cancel();
            return [hash, null] as const;
          }
          if (object.size > MAX_FILE_BYTES || assetBytes + object.size > MAX_RENDER_BYTES) {
            await object.body.cancel();
            throw new ScreenshotTooLarge(
              "The selected images are too large to render together. Request fewer clusters.",
            );
          }
          assetBytes += object.size;
          return [hash, `data:${type};base64,${encodeBase64(await object.arrayBuffer())}`] as const;
        }),
      ),
    );
    const records: TLRecord[] = [];
    let missingImages = 0;
    for (const record of snapshot.records) {
      if (record.typeName !== "asset") {
        records.push(record);
      } else if (record.type === "image") {
        const hash = boardHash(record.props.src);
        const data = hash ? (sources.get(hash) ?? null) : null;
        if (data === null) missingImages++;
        records.push({ ...record, props: { ...record.props, src: data } });
      }
    }

    const input = JSON.stringify({ ...snapshot, records }).replaceAll("<", String.raw`\u003c`);
    if (new TextEncoder().encode(input).byteLength > MAX_RENDER_BYTES) {
      throw new ScreenshotTooLarge(
        "The selected content is too large to render together. Request fewer clusters.",
      );
    }
    const html = template
      .replace(
        "<head>",
        `<head><meta http-equiv="Content-Security-Policy" content="${policy}"><base href="${origin}/">`,
      )
      .replace(
        "</body>",
        () => `<script id="mcp-render-data" type="application/json">${input}</script></body>`,
      );
    const response = await browser.quickAction("screenshot", {
      allowRequestPattern: [`^${escapedAssets}`, "^data:", "^blob:"],
      cacheTTL: 0,
      html,
      selector: READY,
      viewport: { width: snapshot.size, height: snapshot.size, deviceScaleFactor: 1 },
      waitForSelector: { selector: READY, timeout: 20_000, visible: true },
    });
    if (!response.ok || response.headers.get("Content-Type")?.split(";")[0] !== "image/png") {
      await response.body?.cancel();
      throw new Error("Renderer returned no PNG");
    }
    const png = await readCapped(response.body, {
      declared: Number(response.headers.get("Content-Length") ?? "0"),
      max: MAX_PNG_BYTES,
    });
    if (png === "too-large") {
      throw new ScreenshotTooLarge(
        "The screenshot is too large to return. Request a smaller size.",
      );
    }
    return { data: encodeBase64(png), missingImages };
  }) satisfies ScreenshotRenderer;
}
