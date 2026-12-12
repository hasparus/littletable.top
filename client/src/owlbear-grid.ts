import type { Editor } from "tldraw";

import type { Installation } from "../../src/owlbear-installation";
import type { SdkPayload } from "./owlbear-extension";

import { z } from "./zod";

const point = z.object({ x: z.number().min(-1e8).max(1e8), y: z.number().min(-1e8).max(1e8) });
const scalePattern = /^(\d{1,8}(?:\.\d{1,6})?)\s*(.{0,32})$/u;
const settings = z.object({
  type: z.literal("SQUARE"),
  scale: z.string().regex(scalePattern),
  measurement: z.enum(["EUCLIDEAN", "MANHATTAN", "CHEBYSHEV", "ALTERNATING"]),
  style: z.object({
    lineType: z.enum(["SOLID", "DOTTED", "DASHED"]),
    lineWidth: z.number().min(0).max(20),
    lineOpacity: z.number().min(0).max(1),
    lineColor: z.string().regex(/^(?:#[\da-f]{6}|LIGHT|DARK|HIGHLIGHT)$/iu),
  }),
});
const initial = settings.parse({
  type: "SQUARE",
  scale: "1",
  measurement: "EUCLIDEAN",
  style: { lineType: "SOLID", lineWidth: 1, lineOpacity: 0, lineColor: "DARK" },
});
export function gridSettings(editor: Editor, id: string) {
  const grid = settings.safeParse(editor.getCurrentPage().meta["grid:" + id]).data ?? initial;
  return { ...grid, dpi: editor.getDocumentSettings().gridSize };
}
export function gridCommand(
  editor: Editor,
  entry: Installation,
  owner: boolean,
  op: string,
  data: SdkPayload,
) {
  const grid = gridSettings(editor, entry.id);
  const { dpi, measurement, style, scale, type } = grid;
  const [, amount, unit] = scalePattern.exec(scale) ?? [];
  const multiplier = Number(amount);
  function save(change: Partial<z.infer<typeof settings>>) {
    if (!owner || !entry.access.grid || editor.getIsReadonly()) return null;
    const updated = settings.parse({ ...grid, ...change });
    const page = editor.getCurrentPage();
    editor.updatePage({ id: page.id, meta: { ...page.meta, ["grid:" + entry.id]: updated } });
    return {};
  }
  switch (op) {
    case "OBR_SCENE_GRID_GET_DPI":
      return { dpi };
    case "OBR_SCENE_GRID_GET_SCALE":
      return {
        raw: scale,
        parsed: { multiplier, unit, digits: amount?.split(".")[1]?.length ?? 0 },
      };
    case "OBR_SCENE_GRID_GET_TYPE":
      return { type };
    case "OBR_SCENE_GRID_GET_MEASUREMENT":
      return { measurement };
    case "OBR_SCENE_GRID_GET_COLOR":
      return { color: style.lineColor };
    case "OBR_SCENE_GRID_GET_LINE_WIDTH":
      return { lineWidth: style.lineWidth };
    case "OBR_SCENE_GRID_GET_LINE_TYPE":
      return { lineType: style.lineType };
    case "OBR_SCENE_GRID_GET_OPACITY":
      return { opacity: style.lineOpacity };
    case "OBR_SCENE_GRID_SET_TYPE":
      return save({ type: settings.shape.type.parse(data.type) });
    case "OBR_SCENE_GRID_SET_SCALE":
      return save({ scale: settings.shape.scale.parse(data.scale) });
    case "OBR_SCENE_GRID_SET_MEASUREMENT":
      return save({ measurement: settings.shape.measurement.parse(data.measurement) });
    case "OBR_SCENE_GRID_SET_COLOR":
      return save({
        style: { ...style, lineColor: settings.shape.style.shape.lineColor.parse(data.color) },
      });
    case "OBR_SCENE_GRID_SET_LINE_TYPE":
      return save({
        style: { ...style, lineType: settings.shape.style.shape.lineType.parse(data.lineType) },
      });
    case "OBR_SCENE_GRID_SET_LINE_WIDTH":
      return save({ style: { ...style, lineWidth: z.number().parse(data.lineWidth) } });
    case "OBR_SCENE_GRID_SET_OPACITY":
      return save({ style: { ...style, lineOpacity: z.number().parse(data.opacity) } });
    case "OBR_SCENE_GRID_GET_DISTANCE": {
      const from = point.parse(data.from),
        to = point.parse(data.to);
      const x = Math.abs(to.x - from.x) / dpi,
        y = Math.abs(to.y - from.y) / dpi;
      const cells =
        measurement === "EUCLIDEAN"
          ? Math.hypot(x, y)
          : measurement === "MANHATTAN"
            ? x + y
            : measurement === "ALTERNATING"
              ? Math.max(x, y) + Math.floor(Math.min(x, y) / 2)
              : Math.max(x, y);
      return { distance: cells * multiplier };
    }
    case "OBR_SCENE_GRID_SNAP_POSITION": {
      const { x, y } = point.parse(data.position);
      const snap = (value: number, offset: number) =>
        (Math.round(value / dpi - offset) + offset) * dpi;
      const offsets = [
        ...(data.useCorners === false ? [] : [0]),
        ...(data.useCenter === true ? [0.5] : []),
      ];
      const options = offsets.map((offset) => ({ x: snap(x, offset), y: snap(y, offset) }));
      const distance = (p: { x: number; y: number }) => Math.hypot(p.x - x, p.y - y);
      return { position: options.sort((a, b) => distance(a) - distance(b))[0] ?? { x, y } };
    }
    default:
      return null;
  }
}
