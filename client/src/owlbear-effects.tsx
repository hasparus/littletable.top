import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { type Editor, useValue } from "tldraw";

import type { Frame, Result } from "./owlbear-effect-worker";
import type { LocalEffect } from "./owlbear-local";

import { itemId, type TrackerItem } from "./owlbear-items";

const layers = [
  "MAP",
  "GRID",
  "DRAWING",
  "PROP",
  "MOUNT",
  "CHARACTER",
  "ATTACHMENT",
  "NOTE",
  "TEXT",
  "RULER",
  "FOG",
  "POINTER",
  "POST_PROCESS",
  "CONTROL",
  "POPOVER",
];

function renderer(canvas: HTMLCanvasElement) {
  const worker = new Worker(new URL("owlbear-effect-worker.ts", import.meta.url), {
    type: "module",
  });
  const context = canvas.getContext("bitmaprenderer");
  let next: Frame | null = null;
  let busy = true,
    animated = false,
    scheduled = 0,
    timeout = 0,
    last = 0;
  function stop() {
    cancelAnimationFrame(scheduled);
    clearTimeout(timeout);
    worker.terminate();
    context?.transferFromImageBitmap(null);
  }
  function schedule() {
    if (!scheduled && !busy && (next || animated)) scheduled = requestAnimationFrame(render);
  }
  function render(now: number) {
    scheduled = 0;
    if (!next && now - last < 1000 / 30) {
      schedule();
      return;
    }
    last = now;
    busy = true;
    worker.postMessage(next);
    next = null;
    timeout = globalThis.setTimeout(stop, 10_000);
  }
  worker.addEventListener("error", stop);
  worker.addEventListener("message", ({ data }: MessageEvent<Result | null>) => {
    clearTimeout(timeout);
    busy = false;
    if (!data) {
      schedule();
      return;
    }
    const { bitmap } = data;
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    context?.transferFromImageBitmap(bitmap);
    bitmap.close();
    animated = data.animated;
    schedule();
  });
  return {
    stop,
    update(frame: Frame) {
      next = frame;
      schedule();
    },
  };
}

export function EffectLayer({
  editor,
  effects,
  items,
  pageItemId,
  id,
}: {
  editor: Editor;
  effects: LocalEffect[];
  items: TrackerItem[];
  pageItemId?: string;
  id: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef<ReturnType<typeof renderer> | null>(null);
  const host = editor.getContainer().querySelector(".tl-canvas");
  const frame = useValue(
    "Owlbear effects",
    () => {
      const { x, y, z } = editor.getCamera();
      const { w, h } = editor.getViewportScreenBounds();
      const parents = new Map(items.map((item) => [itemId(item, id), item.id]));
      const visible: Frame["effects"] = [];
      for (const effect of effects) {
        if (effect.visible === false) continue;
        if (effect.effectType !== "ATTACHMENT") {
          visible.push(effect);
          continue;
        }
        if (pageItemId && effect.attachedTo === pageItemId) {
          visible.push({ ...effect, effectType: "SCREEN" });
          continue;
        }
        const parent = effect.attachedTo && parents.get(effect.attachedTo);
        const shape = parent && editor.getShape(parent);
        if (!shape || editor.isShapeHidden(shape)) continue;
        const transform = editor.getShapePageTransform(shape);
        const { bounds } = editor.getShapeGeometry(shape);
        const origin = transform.applyToPoint(bounds.point);
        visible.push({
          ...effect,
          width: bounds.w,
          height: bounds.h,
          position: { x: origin.x, y: origin.y },
          rotation: (transform.rotation() * 180) / Math.PI,
        });
      }
      visible.sort(
        (a, b) => layers.indexOf(a.layer) - layers.indexOf(b.layer) || a.zIndex - b.zIndex,
      );
      return {
        width: Math.max(w, 1),
        height: Math.max(h, 1),
        camera: { x, y, z },
        effects: visible,
      };
    },
    [editor, effects, items, id, pageItemId],
  );
  useEffect(() => {
    if (!canvas.current) return;
    const instance = renderer(canvas.current);
    active.current = instance;
    return () => {
      instance.stop();
      active.current = null;
    };
  }, [host]);
  useEffect(() => {
    active.current?.update(frame);
  }, [frame, host]);
  return (
    host &&
    createPortal(
      <canvas
        aria-hidden="true"
        data-owlbear-effects
        ref={canvas}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          pointerEvents: "none",
          zIndex: 998,
        }}
      />,
      host,
    )
  );
}
