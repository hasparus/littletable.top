import { useLayoutEffect } from "react";
import { useAtom, Box, type Editor, useValue } from "tldraw";

import type { Installation } from "../../src/owlbear-installation";
import type { SdkPayload } from "./owlbear-extension";

import { shape, itemId, sceneItems } from "./owlbear-items";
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
const vector = z.object({ x: z.number(), y: z.number(), z: z.number().optional() });
const dimension = z.number().min(0).max(1e7);
const effect = drawing.omit({ shapeType: true, style: true }).extend({
  type: z.literal("EFFECT"),
  effectType: z.enum(["ATTACHMENT", "STANDALONE", "VIEWPORT"]),
  width: dimension,
  height: dimension,
  sksl: z.string().min(1).max(32_768),
  uniforms: z
    .array(
      z.object({
        name: z.string().max(128),
        value: z.union([z.number(), vector, z.array(z.number()).length(9)]),
      }),
    )
    .max(64)
    .default([]),
  layer: z.string().max(32).default("POPOVER"),
  zIndex: z.number().default(0),
  blendMode: z.string().max(32).default("SRC_OVER"),
  locked: z.boolean().optional(),
  disableHit: z.boolean().optional(),
  disableAutoZIndex: z.boolean().optional(),
  disableAttachmentBehavior: z.array(z.string().max(32)).max(16).optional(),
});
export type LocalEffect = z.infer<typeof effect>;
const localItem = z.discriminatedUnion("type", [drawing, effect]);
type LocalItem = z.infer<typeof localItem>;
const query = z.object({ ids: z.array(z.string()).max(128) });
export function useLocalItems(editor: Editor, entry: Installation, owner: boolean) {
  const page = useValue("Local drawing page", () => editor.getCurrentPageId(), [editor]);
  // WARNING: SDK messages can arrive back-to-back before React commits the first change.
  const pages = useAtom<Partial<Record<typeof page, LocalItem[]>>>("Owlbear local pages", {});
  const visible = useValue("Owlbear local items", () => pages.get()[page] ?? [], [pages, page]);
  // WARNING: Background extensions recreate attached effects from shared metadata on re-entry.
  useLayoutEffect(
    () => () => {
      const previous = pages.get()[page];
      if (previous?.some((item) => item.type === "EFFECT" && item.effectType === "ATTACHMENT")) {
        pages.set({
          ...pages.get(),
          [page]: previous.filter(
            (item) => item.type !== "EFFECT" || item.effectType !== "ATTACHMENT",
          ),
        });
      }
    },
    [page, pages],
  );
  function change(next: LocalItem[]) {
    if (
      next.length > 128 ||
      next.filter((item) => item.type === "EFFECT").length > 16 ||
      new Set(next.map((item) => item.id)).size !== next.length
    )
      throw new Error("Invalid local items");
    pages.set({ ...pages.get(), [page]: next });
    return {};
  }
  function handle(op: string, data: SdkPayload) {
    const items = pages.get()[page] ?? [];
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
        const parents = selected.some(
          (item) => item.type === "EFFECT" && item.effectType === "ATTACHMENT",
        )
          ? new Map(
              sceneItems(editor, entry, owner).items.map((actor) => [
                itemId(actor, entry.id),
                actor.id,
              ]),
            )
          : undefined;
        const boxes = selected.flatMap((item) => {
          if (item.type === "EFFECT") {
            if (item.effectType === "VIEWPORT") return editor.getViewportPageBounds();
            if (item.effectType === "ATTACHMENT") {
              const parent = item.attachedTo && parents?.get(item.attachedTo);
              return parent ? (editor.getShapePageBounds(parent) ?? []) : [];
            }
            const a = ((item.rotation ?? 0) * Math.PI) / 180;
            const xx = item.width * (item.scale?.x ?? 1),
              yy = item.height * (item.scale?.y ?? 1);
            return Box.FromPoints(
              [
                [0, 0],
                [xx, 0],
                [0, yy],
                [xx, yy],
              ].map(([x, y]) => ({
                x: item.position.x + x * Math.cos(a) - y * Math.sin(a),
                y: item.position.y + x * Math.sin(a) + y * Math.cos(a),
              })),
            );
          }
          const { position, width, height, scale, rotation } = item;
          const w = Math.abs(width * (scale?.x ?? 1)),
            h = Math.abs(height * (scale?.y ?? 1));
          const angle = ((rotation ?? 0) * Math.PI) / 180;
          const x = (w * Math.abs(Math.cos(angle)) + h * Math.abs(Math.sin(angle))) / 2;
          const y = (h * Math.abs(Math.cos(angle)) + w * Math.abs(Math.sin(angle))) / 2;
          return new Box(position.x - x, position.y - y, 2 * x, 2 * y);
        });
        if (boxes.length === 0) return null;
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
        return change([...items, ...z.array(localItem).max(128).parse(data.items)]);
      case "OBR_SCENE_LOCAL_UPDATE_ITEMS": {
        const updates = z
          .array(z.looseObject({ id: z.string() }))
          .max(128)
          .parse(data.updates);
        const changes = new Map(updates.map((item) => [item.id, item]));
        return change(
          items.map((item) =>
            localItem.parse({ ...item, ...changes.get(item.id), type: item.type }),
          ),
        );
      }
      default:
        return null;
    }
  }
  return { items: visible, handle };
}
