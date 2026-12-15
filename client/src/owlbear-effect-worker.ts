/// <reference lib="webworker" />
import CanvasKitInit, { type RuntimeEffect, type Surface } from "canvaskit-wasm";
import wasm from "canvaskit-wasm/bin/canvaskit.wasm?url";

import type { LocalEffect } from "./owlbear-local";

type RenderEffect = Omit<LocalEffect, "effectType"> & {
  effectType: LocalEffect["effectType"] | "SCREEN";
};
export type Frame = {
  width: number;
  height: number;
  camera: { x: number; y: number; z: number };
  effects: RenderEffect[];
};
export type Result = { bitmap: ImageBitmap; animated: boolean };
declare const self: DedicatedWorkerGlobalScope;
const kit = await CanvasKitInit({ locateFile: () => wasm });
const compiled = new Map<string, RuntimeEffect | null>();
const paint = new kit.Paint();
const gpuCanvas = new OffscreenCanvas(1, 1);
const handle = kit.GetWebGLContext(gpuCanvas, { antialias: 0, depth: 0, stencil: 8 });
const gpu = handle > 0 ? kit.MakeWebGLContext(handle) : null;
const target = gpu ? gpuCanvas : new OffscreenCanvas(1, 1);

let surface: Surface | null = null;
let frame: Frame;
const modes = new Map(
  Object.entries(kit.BlendMode).map(([name, mode]) => [name.toUpperCase(), mode]),
);
function draw(item: RenderEffect, view: number[], time: number) {
  if (!compiled.has(item.sksl)) {
    compiled.set(item.sksl, kit.RuntimeEffect.Make(item.sksl));
  }
  const program = compiled.get(item.sksl);
  if (!program || !surface) return false;
  const canvas = surface.getCanvas();
  const { width, height, position, scale = { x: 1, y: 1 }, rotation = 0 } = item;
  const screen = item.effectType === "SCREEN";
  const viewport = screen || item.effectType === "VIEWPORT";
  const theta = (rotation * Math.PI) / 180,
    c = Math.cos(theta),
    s = Math.sin(theta);
  const model = [
    c * scale.x,
    -s * scale.y,
    position.x,
    s * scale.x,
    c * scale.y,
    position.y,
    0,
    0,
    1,
  ];
  const modelView = kit.Matrix.multiply(view, model);
  const values = new Map<string, number[]>();
  for (const { name, value } of item.uniforms) {
    values.set(
      name,
      value instanceof Object
        ? Array.isArray(value)
          ? value
          : value.z === undefined
            ? [value.x, value.y]
            : [value.x, value.y, value.z]
        : [value],
    );
  }
  values.set("time", [time]);
  values.set("size", viewport ? [frame.width, frame.height] : [width, height]);
  values.set("position", [position.x, position.y]);
  values.set("scale", [scale.x, scale.y]);
  values.set("rotation", [rotation]);
  values.set("model", model);
  values.set("view", view);
  values.set("modelView", modelView);
  const uniforms = new Float32Array(program.getUniformFloatCount());
  let animated = false;
  for (let i = 0; i < program.getUniformCount(); i++) {
    const name = program.getUniformName(i);
    const spec = program.getUniform(i);
    const value = values.get(name);
    animated ||= name === "time";
    if (value?.length === spec.columns * spec.rows) uniforms.set(value, spec.slot);
  }
  const shader = program.makeShader(uniforms);
  if (!shader) return false;
  canvas.save();
  try {
    paint.setShader(shader);
    paint.setBlendMode(modes.get(item.blendMode.replaceAll("_", "")) ?? kit.BlendMode.SrcOver);
    if (!screen) {
      canvas.scale(view[0], view[4]);
      canvas.translate(view[2] / view[0], view[5] / view[4]);
    }
    if (!viewport) {
      canvas.translate(position.x, position.y);
      canvas.rotate(rotation, 0, 0);
      canvas.scale(scale.x, scale.y);
    }
    if (viewport) canvas.drawPaint(paint);
    else canvas.drawRect(kit.XYWHRect(0, 0, width, height), paint);
  } finally {
    canvas.restore();
    shader.delete();
  }
  return animated;
}

self.addEventListener("message", ({ data }: MessageEvent<Frame | null>) => {
  if (data) {
    frame = data;
    for (const [code, program] of compiled) {
      if (!frame.effects.some((effect) => effect.sksl === code)) {
        program?.delete();
        compiled.delete(code);
      }
    }
  }
  const {
    width,
    height,
    camera: { x, y, z },
    effects,
  } = frame;
  const ratio = Math.min(
    1,
    Math.sqrt((gpu ? 2_000_000 : 32_000) / (width * height)),
    4096 / Math.max(width, height),
  );
  const w = Math.ceil(width * ratio),
    h = Math.ceil(height * ratio);
  if (!surface || target.width !== w || target.height !== h) {
    surface?.dispose();
    target.width = w;
    target.height = h;
    surface = gpu
      ? kit.MakeOnScreenGLSurface(gpu, w, h, kit.ColorSpace.SRGB)
      : kit.MakeSWCanvasSurface(target);
    if (!surface) throw new Error("Effect surface unavailable");
  }
  const canvas = surface.getCanvas();
  canvas.clear(kit.TRANSPARENT);
  canvas.save();
  canvas.scale(w / width, h / height);
  const view = [z, 0, x * z, 0, z, y * z, 0, 0, 1];
  // WARNING: Epoch seconds lose sub-second animation when converted to a 32-bit uniform.
  const time = (Date.now() % 86_400_000) / 1000;
  let animated = false;
  for (const effect of effects) animated = draw(effect, view, time) || animated;
  canvas.restore();
  surface.flush();
  const bitmap = target.transferToImageBitmap();
  self.postMessage({ bitmap, animated } satisfies Result, [bitmap]);
});

// WARNING: Messages sent before the async WASM initialization completes can be lost.
self.postMessage(null);
