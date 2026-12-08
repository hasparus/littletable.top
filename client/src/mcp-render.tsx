import { getAssetUrlsByImport } from "@tldraw/assets/imports.vite";
import { createRoot } from "react-dom/client";
import {
  Box,
  createTLStore,
  defaultAssetUtils,
  defaultBindingUtils,
  defaultShapeUtils,
  type Editor,
  EmbedShapeUtil,
  Tldraw,
} from "tldraw";
import "tldraw/tldraw.css";

import type { ScreenshotSnapshot } from "../../src/mcp/screenshot-snapshot";
import type { ClientSettings } from "../settings";

import { boardThemes } from "./ink";

declare const __TABLETOP__: ClientSettings;

const embeds = EmbedShapeUtil.configure({ embedDefinitions: [] });
const shapeUtils = defaultShapeUtils.map((util) => (util.type === "embed" ? embeds : util));
const assetUrls = getAssetUrlsByImport();
const padding = 24;

async function render(editor: Editor, { pageId, shapeIds, size, theme }: ScreenshotSnapshot) {
  editor.setCurrentPage(pageId);
  const shapes = editor.getShapeAndDescendantIds(shapeIds);
  const bounds = [...shapes].flatMap((id) => editor.getShapeMaskedPageBounds(id) ?? []);
  if (bounds.length === 0) throw new Error("No visible shapes");
  const box = Box.Common(bounds);
  const scale = Math.min(8, size / (Math.max(box.width, box.height) + 2 * padding));
  const { blob } = await editor.toImage(shapeIds, {
    background: true,
    bounds: box,
    darkMode: theme === "dark",
    format: "png",
    padding,
    pixelRatio: 1,
    scale,
  });
  const image = new Image();
  image.style.display = "block";
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  image.id = "mcp-screenshot-ready";
  document.body.append(image);
}

const payload = document.getElementById("mcp-render-data");
const container = document.getElementById("mcp-render-root");
if (payload?.textContent && container) {
  // WARNING: Keep the snapshot source private. SAFETY: Only the MCP Worker inserts this payload.
  const snapshot = JSON.parse(payload.textContent) as ScreenshotSnapshot;
  payload.remove();
  const store = createTLStore({
    assetUtils: defaultAssetUtils,
    bindingUtils: defaultBindingUtils,
    shapeUtils,
    themes: boardThemes,
  });
  store.put(snapshot.records);
  createRoot(container).render(
    <Tldraw
      assetUrls={assetUrls}
      colorScheme={snapshot.theme}
      hideUi
      licenseKey={__TABLETOP__.licenseKey || undefined}
      onMount={(editor) => {
        void render(editor, snapshot).catch(reportError);
      }}
      shapeUtils={[embeds]}
      store={store}
      themes={boardThemes}
    />,
  );
}
