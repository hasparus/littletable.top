import { Box, type Editor, type TLShapeId } from "tldraw";

import { z } from "./zod";

const point = z.object({ x: z.number().min(-1e8).max(1e8), y: z.number().min(-1e8).max(1e8) });
export const navigationFields = {
  position: point.optional(),
  scale: z.number().min(0.01).max(100).optional(),
  replace: z.boolean().optional(),
  bounds: z.object({ min: point, max: point }).optional(),
  items: z.array(z.string()).max(128).optional(),
  ids: z.array(z.string()).max(128).optional(),
  point: point.optional(),
  transform: z.object({ scale: z.number().min(0.01).max(100), position: point }).optional(),
};
type Input = z.infer<z.ZodObject<typeof navigationFields>>;

export function navigateTracker(
  editor: Editor,
  op: string,
  data: Input,
  actors: { id: TLShapeId }[],
) {
  const tokens = new Map(actors.map((actor) => [String(actor.id), actor.id]));
  const viewport = editor.getViewportScreenBounds();
  const camera = editor.getCamera();
  switch (op) {
    case "OBR_VIEWPORT_RESET":
      editor.resetZoom();
      return {
        transform: {
          scale: editor.getZoomLevel(),
          position: { x: editor.getCamera().x, y: editor.getCamera().y },
        },
      };
    case "OBR_VIEWPORT_GET_POSITION":
      return { position: { x: camera.x * camera.z, y: camera.y * camera.z } };
    case "OBR_VIEWPORT_SET_POSITION":
      if (!data.position) return null;
      editor.setCamera({
        x: data.position.x / camera.z,
        y: data.position.y / camera.z,
        z: camera.z,
      });
      return {};
    case "OBR_VIEWPORT_SET_SCALE":
      if (!data.scale) return null;
      editor.setCamera({ x: camera.x, y: camera.y, z: data.scale });
      return {};
    case "OBR_VIEWPORT_ANIMATE_TO_BOUNDS": {
      if (!data.bounds) return null;
      const { min, max } = data.bounds;
      if (max.x <= min.x || max.y <= min.y) return null;
      editor.zoomToBounds(new Box(min.x, min.y, max.x - min.x, max.y - min.y));
      return {};
    }
    case "OBR_PLAYER_DESELECT": {
      const ids = data.items ?? [...tokens.keys()];
      editor.deselect(...ids.flatMap((id) => tokens.get(id) ?? []));
      return {};
    }
    case "OBR_PLAYER_SELECT": {
      const selected = (data.items ?? []).flatMap((id) => tokens.get(id) ?? []);
      if (selected.length === 0) return null;
      editor.select(...(data.replace === false ? editor.getSelectedShapeIds() : []), ...selected);
      return {};
    }
    case "OBR_SCENE_ITEMS_GET_ITEM_BOUNDS": {
      const boxes = (data.ids ?? []).flatMap((id) => {
        const token = tokens.get(id);
        return token ? (editor.getShapePageBounds(token) ?? []) : [];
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
    case "OBR_VIEWPORT_GET_WIDTH":
      return { width: viewport.w };
    case "OBR_VIEWPORT_GET_HEIGHT":
      return { height: viewport.h };
    case "OBR_VIEWPORT_GET_SCALE":
      return { scale: editor.getZoomLevel() };
    case "OBR_VIEWPORT_TRANSFORM_POINT": {
      if (!data.point) return null;
      const screen = editor.pageToScreen(data.point);
      return { point: { x: screen.x - viewport.x, y: screen.y - viewport.y } };
    }
    case "OBR_VIEWPORT_INVERSE_TRANSFORM_POINT": {
      if (!data.point) return null;
      const world = editor.screenToPage({
        x: data.point.x + viewport.x,
        y: data.point.y + viewport.y,
      });
      return { point: { x: world.x, y: world.y } };
    }
    case "OBR_VIEWPORT_ANIMATE_TO": {
      if (!data.transform) return null;
      const { position, scale } = data.transform;
      editor.setCamera({ x: position.x / scale, y: position.y / scale, z: scale });
      return {};
    }
    default:
      return null;
  }
}
