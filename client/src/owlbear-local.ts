import { useState } from "react";
import { Box, type Editor, useValue } from "tldraw";

import type { SdkPayload } from "./owlbear-extension";

import { shape } from "./owlbear-items";
import { z } from "./zod";

const color = z.string().regex(/^#[a-f\d]{3,8}$/iu);
const style = z.object({
  strokeColor: color.optional(),
  strokeWidth: z.number().min(0).max(200).optional(),
  strokeOpacity: z.number().min(0).max(1).optional(),
  fillColor: color.optional(),
  fillOpacity: z.number().min(0).max(1).optional(),
});
const drawing = shape.extend({
  style: style.optional(),
  visible: z.boolean().optional(),
  attachedTo: z.string().optional(),
  scale: z
    .object({ x: z.number().min(-100).max(100), y: z.number().min(-100).max(100) })
    .optional(),
});
export type LocalDrawing = z.infer<typeof drawing>;
const query = z.object({ ids: z.array(z.string()).max(128) });
export function useLocalDrawings(editor: Editor) {
  const page = useValue("Local drawing page", () => editor.getCurrentPageId(), [editor]);
  const [pages, setPages] = useState<Partial<Record<typeof page, LocalDrawing[]>>>({});
  const items = pages[page] ?? [];
  function change(next: LocalDrawing[]) {
    if (next.length > 128 || new Set(next.map((item) => item.id)).size !== next.length)
      throw new Error("Invalid local drawings");
    setPages((prev) => ({ ...prev, [page]: next }));
    return {};
  }
  function handle(op: string, data: SdkPayload) {
    switch (op) {
      case "OBR_SCENE_LOCAL_GET_ALL_ITEMS":
        return { items };
      case "OBR_SCENE_LOCAL_GET_ITEMS":
      case "OBR_SCENE_LOCAL_GET_ITEM_ATTACHMENTS":
      case "OBR_SCENE_LOCAL_DELETE_ITEMS":
      case "OBR_SCENE_LOCAL_GET_ITEM_BOUNDS": {
        const ids = new Set(query.parse(data).ids);
        if (op === "OBR_SCENE_LOCAL_GET_ITEM_ATTACHMENTS")
          return {
            items: items.filter((item) => item.attachedTo && ids.has(item.attachedTo)),
          };
        if (op === "OBR_SCENE_LOCAL_DELETE_ITEMS")
          return change(items.filter((item) => !ids.has(item.id)));
        const selected = items.filter((item) => ids.has(item.id));
        if (op === "OBR_SCENE_LOCAL_GET_ITEMS") return { items: selected };
        if (selected.length === 0) return null;
        const boxes = selected.map(({ position, width, height, scale, rotation }) => {
          const w = Math.abs(width * (scale?.x ?? 1)),
            h = Math.abs(height * (scale?.y ?? 1));
          const angle = ((rotation ?? 0) * Math.PI) / 180;
          const x = (w * Math.abs(Math.cos(angle)) + h * Math.abs(Math.sin(angle))) / 2;
          const y = (h * Math.abs(Math.cos(angle)) + w * Math.abs(Math.sin(angle))) / 2;
          return new Box(position.x - x, position.y - y, 2 * x, 2 * y);
        });
        const { minX, minY, maxX, maxY, w, h, center } = Box.Common(boxes);
        return {
          bounds: {
            min: { x: minX, y: minY },
            max: { x: maxX, y: maxY },
            width: w,
            height: h,
            center: { x: center.x, y: center.y },
          },
        };
      }
      case "OBR_SCENE_LOCAL_ADD_ITEMS":
        return change([...items, ...z.array(drawing).max(128).parse(data.items)]);
      case "OBR_SCENE_LOCAL_UPDATE_ITEMS": {
        const updates = z
          .array(drawing.partial().required({ id: true }))
          .max(128)
          .parse(data.updates);
        const changes = new Map(updates.map((item) => [item.id, item]));
        return change(items.map((item) => drawing.parse({ ...item, ...changes.get(item.id) })));
      }
      default:
        return null;
    }
  }
  return { items, handle };
}
