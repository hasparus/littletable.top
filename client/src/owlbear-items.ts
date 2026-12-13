import { createShapeId, type Editor, type TLGeoShape, type TLShapeId, toRichText } from "tldraw";

import type { Installation } from "../../src/owlbear-installation";
import type { SdkPayload } from "./owlbear-extension";

import { initiativeValue, trackerKey } from "./owlbear-extension";
import { z } from "./zod";

export type TrackerItem = {
  id: TLShapeId;
  type: string;
  layer: string;
  name: string;
  text: { plainText: string };
  visible: boolean;
  metadata: { [trackerKey]?: InitiativeValue };
};
export type InitiativeValue = z.infer<typeof initiativeValue>;
const coordinate = z.number().min(-1e7).max(1e7);
const position = z.object({ x: coordinate, y: coordinate });
const dimension = z.number().min(1).max(10_000);
const label = z.string().max(512);
const metadata = z
  .record(z.string(), z.json())
  .refine((value) => JSON.stringify(value).length <= 4096);
const update = z
  .object({
    id: z.string(),
    type: z.string().optional(),
    metadata: metadata.optional(),
    position: position.optional(),
    rotation: coordinate.optional(),
    name: label.optional(),
    text: z.object({ plainText: label }).optional(),
    width: dimension.optional(),
    height: dimension.optional(),
  })
  .strict();
export const shape = z.object({
  id: z.string().regex(/^[\w-]{1,100}$/u),
  type: z.literal("SHAPE"),
  shapeType: z.enum(["RECTANGLE", "CIRCLE", "TRIANGLE", "HEXAGON"]),
  name: label,
  position,
  rotation: coordinate.optional(),
  width: dimension,
  height: dimension,
  metadata: metadata.optional(),
});
const shapes = {
  RECTANGLE: "rectangle",
  CIRCLE: "ellipse",
  TRIANGLE: "triangle",
  HEXAGON: "hexagon",
} as const;
const shapeIdPrefix = (id: string) => "shape:obr-" + id + "-";

export function itemId(item: TrackerItem, id?: string) {
  const prefix = id && shapeIdPrefix(id);
  return prefix && item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id;
}

export function sceneItems(editor: Editor, entry: Installation, owner: boolean) {
  const selectedIds = new Set(owner || entry.access.scene ? editor.getSelectedShapeIds() : []);
  const items: TrackerItem[] = [];
  for (const token of editor.getCurrentPageShapesSorted()) {
    if (
      (token.type !== "geo" && token.type !== "image") ||
      token.meta.owlbearInitiativePanel ||
      token.meta.gizmo ||
      token.meta.deckId ||
      editor.isShapeHidden(token)
    )
      continue;
    const value = initiativeValue.safeParse(token.meta[trackerKey]).data;
    if (!entry.access.scene && !value && !selectedIds.has(token.id)) continue;
    const name = (
      editor.getShapeUtil(token).getText(token)?.trim() ||
      (token.type === "image" && token.props.altText) ||
      token.id.slice(6)
    ).slice(0, 512);
    const extra = metadata.safeParse(token.meta["obr:" + entry.id]).data;
    const created = token.type === "geo" && token.id.startsWith(shapeIdPrefix(entry.id));
    const actor = {
      id: token.id,
      type: created ? "SHAPE" : "IMAGE",
      layer: created ? "DRAWING" : "CHARACTER",
      shapeType: created
        ? Object.entries(shapes).find(([, geo]) => geo === token.props.geo)?.[0]
        : undefined,
      name,
      text: { plainText: name },
      visible: true,
      locked: editor.isShapeOrAncestorLocked(token),
      position: { x: token.x, y: token.y },
      rotation: (token.rotation * 180) / Math.PI,
      scale: { x: 1, y: 1 },
      width: token.props.w,
      height: token.props.h,
      metadata: { ...extra, ...(value && { [trackerKey]: value }) },
    };
    items.push(actor);
  }
  return {
    items,
    selected: items
      .filter((actor) => selectedIds.has(actor.id) && !editor.isShapeOrAncestorLocked(actor.id))
      .slice(0, 128),
  };
}

type Scene = {
  editor: Editor;
  items: TrackerItem[];
  owner: boolean;
  entry?: Installation;
  practice?: (updates: { id: TLShapeId; value?: InitiativeValue }[]) => void;
};
export function changeItems(
  { editor, items, owner, entry, practice }: Scene,
  op: string,
  input: SdkPayload,
) {
  const actors = new Map(items.map((item) => [itemId(item, entry?.id), item]));
  const editable = owner && entry?.access.edit;
  if (editor.getIsReadonly()) return null;
  function find(id: string) {
    const actor = actors.get(id);
    const token = actor && editor.getShape(actor.id);
    if (
      !actor ||
      !token ||
      editor.isShapeOrAncestorLocked(token) ||
      editor.isShapeHidden(token) ||
      token.meta.gizmo ||
      token.meta.deckId ||
      token.meta.owlbearInitiativePanel ||
      editor.getAncestorPageId(token) !== editor.getCurrentPageId() ||
      (token.type !== "image" && token.type !== "geo")
    )
      throw new Error("Piece unavailable");
    return { actor, token };
  }
  if (op === "OBR_SCENE_ITEMS_DELETE_ITEMS") {
    if (!owner || !entry?.access.delete) return null;
    const { ids } = z.object({ ids: z.array(z.string()).max(128) }).parse(input);
    editor.deleteShapes(ids.map((id) => find(id).actor.id));
  } else if (op === "OBR_SCENE_ITEMS_ADD_ITEMS") {
    if (!editable || !entry) return null;
    const additions = z.object({ items: z.array(shape).max(64) }).parse(input).items;
    const seen = new Set<string>();
    editor.createShapes<TLGeoShape>(
      additions.map((item) => {
        const id = createShapeId("obr-" + entry.id + "-" + item.id);
        if (seen.has(id) || editor.getShape(id)) throw new Error("Duplicate item");
        seen.add(id);
        return {
          id,
          type: "geo",
          x: item.position.x,
          y: item.position.y,
          rotation: ((item.rotation ?? 0) * Math.PI) / 180,
          props: {
            w: item.width,
            h: item.height,
            geo: shapes[item.shapeType],
            richText: toRichText(item.name),
          },
          meta: { ["obr:" + entry.id]: item.metadata ?? {} },
        };
      }),
    );
  } else if (op === "OBR_SCENE_ITEMS_UPDATE_ITEMS") {
    const { updates } = z.object({ updates: z.array(update).max(128) }).parse(input);
    const changes = updates
      .filter((item) => Object.keys(item).some((key) => key !== "id" && key !== "type"))
      .map(({ id, type, metadata: meta, ...props }) => {
        const { actor, token } = find(id);
        const value = initiativeValue.optional().parse(meta?.[trackerKey]);
        const extra = Object.fromEntries(
          Object.entries(meta ?? {}).filter(([key]) => key !== trackerKey),
        );
        if (
          (!editable && (Object.keys(props).length > 0 || Object.keys(extra).length > 0)) ||
          (!owner && (!actor.metadata[trackerKey] || !value))
        )
          throw new Error("Permission denied");
        if (type && type !== actor.type) throw new Error("Invalid piece type");
        const name = props.text?.plainText ?? props.name;
        return {
          id: token.id,
          value,
          shape: {
            id: token.id,
            type: token.type,
            ...props.position,
            ...(props.rotation !== undefined && { rotation: (props.rotation * Math.PI) / 180 }),
            props: {
              ...(props.width && { w: props.width }),
              ...(props.height && { h: props.height }),
              ...(name !== undefined &&
                (token.type === "geo" ? { richText: toRichText(name) } : { altText: name })),
            },
            meta: meta && { [trackerKey]: value, ...(editable && { ["obr:" + entry.id]: extra }) },
          },
        };
      });
    if (practice) practice(changes);
    else editor.updateShapes(changes.map((change) => change.shape));
  } else return null;
  return {};
}
