import type { Editor } from "tldraw";

import type { Installation } from "../../src/owlbear-installation";
import type { SdkPayload } from "./owlbear-extension";

import { z } from "./zod";

const style = z.object({
  color: z.string().regex(/^#[\da-f]{6}$/iu),
  strokeWidth: z.number().min(0).max(1000),
});
const settings = z.object({ filled: z.boolean(), style });
const initial = { filled: false, style: { color: "#222639", strokeWidth: 1 } };
export function readFog(editor: Editor, id: string) {
  return settings.safeParse(editor.getCurrentPage().meta["fog:" + id]).data ?? initial;
}

export function sceneCommand(
  editor: Editor,
  entry: Installation,
  owner: boolean,
  op: string,
  data: SdkPayload,
) {
  const canChange = owner && !editor.getIsReadonly();
  const { access, id } = entry;
  if (op.startsWith("OBR_SCENE_HISTORY_")) {
    if (!canChange || !access.history) return null;
    switch (op) {
      case "OBR_SCENE_HISTORY_UNDO":
        editor.undo();
        return {};
      case "OBR_SCENE_HISTORY_REDO":
        editor.redo();
        return {};
      case "OBR_SCENE_HISTORY_CAN_UNDO":
        return { canUndo: editor.getCanUndo() };
      case "OBR_SCENE_HISTORY_CAN_REDO":
        return { canRedo: editor.getCanRedo() };
      default:
        return null;
    }
  }
  if (op === "OBR_ASSETS_UPLOAD_IMAGES") {
    if (!canChange || !access.upload) return null;
    const { images } = z
      .object({
        images: z
          .array(z.object({ name: z.string().max(200), file: z.instanceof(Blob) }))
          .min(1)
          .max(8),
      })
      .parse(data);
    if (images.reduce((sum, image) => sum + image.file.size, 0) > 10_000_000) return null;
    const files = images.map(({ name, file }) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
        throw new Error("Unsupported image");
      return new File([file], name, { type: file.type });
    });
    return editor.putExternalContent({ type: "files", files }).then(() => ({}));
  }
  if (!op.startsWith("OBR_SCENE_FOG_")) return null;
  const fog = readFog(editor, id);
  switch (op) {
    case "OBR_SCENE_FOG_GET_COLOR":
      return { color: fog.style.color };
    case "OBR_SCENE_FOG_GET_STROKE_WIDTH":
      return { strokeWidth: fog.style.strokeWidth };
    case "OBR_SCENE_FOG_GET_FILLED":
      return { filled: fog.filled };
    case "OBR_SCENE_FOG_SET_COLOR":
    case "OBR_SCENE_FOG_SET_STROKE_WIDTH":
    case "OBR_SCENE_FOG_SET_FILLED": {
      if (!canChange || !access.fog) return null;
      const next = op.endsWith("FILLED")
        ? { ...fog, filled: z.boolean().parse(data.filled) }
        : { ...fog, style: style.parse({ ...fog.style, ...data }) };
      const page = editor.getCurrentPage();
      editor.updatePage({ id: page.id, meta: { ...page.meta, ["fog:" + id]: next } });
      return {};
    }
    default:
      return null;
  }
}
