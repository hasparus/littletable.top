import type { Editor } from "tldraw";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { SdkPayload } from "./owlbear-extension";

import { itemId, type TrackerItem } from "./owlbear-items";
import { z } from "./zod";

const name = z.string().min(1).max(160);
const metadata = z.record(z.string(), z.json());
const definition = z.object({
  id: name,
  defaultMode: name.optional(),
  defaultMetadata: metadata.optional(),
  icons: z
    .array(
      z.object({
        label: name,
        filter: z
          .object({
            activeTools: z.array(name).optional(),
            activeModes: z.array(name).optional(),
            roles: z.array(name).optional(),
          })
          .optional(),
      }),
    )
    .max(32),
});
type Tool = z.infer<typeof definition> & { kind: "TOOL" | "TOOL_MODE" | "TOOL_ACTION" };
const active = z.object({ toolId: name, modeId: name });

export function useExtensionTools(
  editor: Editor,
  items: TrackerItem[],
  extension: string | undefined,
  owner: boolean,
  post: (id: string, data: SdkPayload) => void,
) {
  const [tools, setTools] = useState<Tool[]>([]);
  const [chosen, setChosen] = useState<{ toolId: string; modeId?: string }>();
  const armed = useRef<string | null>(null);
  const tool = tools.find((t) => t.kind === "TOOL" && t.id === chosen?.toolId);
  const mode = tools.find((t) => t.kind === "TOOL_MODE" && t.id === chosen?.modeId);
  const context = {
    activeTool: tool?.id,
    activeMode: mode?.id,
    metadata: tool?.defaultMetadata ?? {},
  };

  function handle(op: string, data: SdkPayload) {
    switch (op) {
      case "OBR_TOOL_CREATE":
      case "OBR_TOOL_ACTION_CREATE":
      case "OBR_TOOL_MODE_CREATE": {
        const kind =
          op === "OBR_TOOL_CREATE"
            ? "TOOL"
            : op === "OBR_TOOL_ACTION_CREATE"
              ? "TOOL_ACTION"
              : "TOOL_MODE";
        const next: Tool = { kind, ...definition.parse(data) };
        setTools((prev) =>
          [...prev.filter((t) => t.id !== next.id || t.kind !== kind), next].slice(0, 40),
        );
        return {};
      }
      case "OBR_TOOL_REMOVE":
      case "OBR_TOOL_ACTION_REMOVE":
      case "OBR_TOOL_MODE_REMOVE": {
        const id = name.parse(data.id);
        if (id === tool?.id || id === mode?.id) choose();
        setTools((prev) => prev.filter((t) => t.id !== id || op !== "OBR_" + t.kind + "_REMOVE"));
        return {};
      }
      case "OBR_TOOL_GET_ACTIVE":
        return { id: tool?.id };
      case "OBR_TOOL_MODE_GET_ACTIVE":
        return { id: mode?.id };
      case "OBR_TOOL_GET_METADATA":
        return {
          metadata: tools.find((t) => t.id === data.id && t.kind === "TOOL")?.defaultMetadata ?? {},
        };
      case "OBR_TOOL_SET_METADATA": {
        const value = metadata.parse(data.update);
        setTools((prev) =>
          prev.map((t) =>
            t.id === data.toolId && t.kind === "TOOL"
              ? { ...t, defaultMetadata: { ...t.defaultMetadata, ...value } }
              : t,
          ),
        );
        return {};
      }
      case "OBR_TOOL_ACTIVATE": {
        const next = tools.find((t) => t.kind === "TOOL" && t.id === data.id);
        if (!next || armed.current !== next.id) return null;
        armed.current = null;
        choose({ toolId: next.id, modeId: next.defaultMode });
        return {};
      }
      case "OBR_TOOL_MODE_ACTIVATE": {
        const next = active.parse(data);
        if (next.toolId !== tool?.id) return null;
        choose(next);
        return {};
      }
      default:
        return null;
    }
  }
  function click(button: Tool) {
    if (button === tool) {
      choose();
      return;
    }
    if (button.kind === "TOOL") armed.current = button.id;
    post("OBR_" + button.kind + "_EVENT_CLICK", { id: button.id, elementId: button.id, context });
  }
  const buttons = tools.flatMap((button) => {
    if (button.kind !== "TOOL" && !tool) return [];
    const label = button.icons.find(({ filter }) => {
      if (filter?.roles && !filter.roles.includes(owner ? "GM" : "PLAYER")) return false;
      if (filter?.activeTools && (!tool || !filter.activeTools.includes(tool.id))) return false;
      return !filter?.activeModes || (!!mode && filter.activeModes.includes(mode.id));
    })?.label;
    return label ? [{ button, label, pressed: button === tool || button === mode }] : [];
  });
  function choose(next?: typeof chosen) {
    armed.current = null;
    if (mode) post("OBR_TOOL_MODE_EVENT_DEACTIVATE", { id: mode.id, context });
    setChosen(next);
    if (next?.toolId !== tool?.id) post("OBR_TOOL_ACTIVE_EVENT_CHANGE", { id: next?.toolId });
    post("OBR_TOOL_MODE_ACTIVE_EVENT_CHANGE", { id: next?.modeId });
    if (next?.modeId)
      post("OBR_TOOL_MODE_EVENT_ACTIVATE", {
        id: next.modeId,
        context: {
          activeTool: next.toolId,
          activeMode: next.modeId,
          metadata: tools.find((t) => t.id === next.toolId)?.defaultMetadata ?? {},
        },
      });
  }
  const escape = useEffectEvent(() => choose());
  const pointer = useEffectEvent((event: PointerEvent, action: string) => {
    const { clientX: x, clientY: y, altKey, ctrlKey, metaKey, shiftKey } = event;
    const point = editor.screenToPage({ x, y });
    const shape = editor.getShapeAtPoint(point);
    const item = items.find((actor) => actor.id === shape?.id);
    const target = item && { ...item, id: itemId(item, extension) };
    post("OBR_TOOL_MODE_EVENT_TOOL_" + action, {
      id: mode?.id,
      context,
      event: {
        pointerPosition: { x: point.x, y: point.y },
        target,
        altKey,
        ctrlKey,
        metaKey,
        shiftKey,
      },
    });
  });
  useEffect(() => {
    if (!mode?.id) return;
    const canvas = editor.getContainer().querySelector<HTMLElement>(".tl-canvas");
    if (!canvas) return;
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let down: number | undefined;
    let dragging = false;
    function handlePointer(event: PointerEvent) {
      if (!event.isPrimary || event.button > 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "pointerdown") {
        down = event.pointerId;
        canvas?.setPointerCapture(down);
        pointer(event, "DOWN");
      } else if (event.type === "pointermove") {
        if (down === event.pointerId) {
          pointer(event, dragging ? "DRAG_MOVE" : "DRAG_START");
          dragging = true;
        } else pointer(event, "MOVE");
      } else if (down === event.pointerId) {
        if (event.type === "pointercancel") pointer(event, "DRAG_CANCEL");
        else {
          pointer(event, "UP");
          pointer(event, dragging ? "DRAG_END" : "CLICK");
        }
        dragging = false;
        down = undefined;
      }
    }
    canvas.addEventListener("pointerdown", handlePointer, options);
    canvas.addEventListener("pointermove", handlePointer, options);
    canvas.addEventListener("pointerup", handlePointer, options);
    canvas.addEventListener("pointercancel", handlePointer, options);
    globalThis.addEventListener(
      "keydown",
      (event) => {
        if (event instanceof KeyboardEvent && event.key === "Escape") escape();
      },
      options,
    );
    return () => controller.abort();
  }, [editor, mode?.id]);
  return { buttons, click, handle, active: tool, stop: () => choose() };
}
