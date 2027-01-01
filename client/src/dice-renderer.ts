import type { DieMesh } from "./dice-mesh";

import { add, type Quat, rotate, scale, type Vec } from "./dice-math";
import { BASE_TRAY, type Tray, TRAY_MARGIN } from "./dice-physics";

/** Low quality uses one device pixel per CSS pixel and disables the clearcoat. */
export type Tier = "full" | "low";
export type Rgb = [number, number, number];
/** The core and rounding define the solid. Smooth controls lighting toward the enclosing sphere. */
export type Model = {
  /** Red holds the numerals, or a metal model's slope toward x. Green holds its slope toward z and blue its polish. */
  atlas: HTMLCanvasElement | HTMLImageElement;
  coat: number;
  core: Vec[];
  mesh: DieMesh;
  metal: boolean;
  rounding: number;
  smooth: number;
};
/** A die in model units scaled by size. */
export type Pose = {
  color?: Rgb;
  dimmed: number;
  model: Model;
  position: Vec;
  rotation: Quat;
  size: number;
};

export type Renderer = {
  dispose: () => void;
  draw: (poses: Pose[], tray: Tray, bodyColor: Rgb, dark: boolean) => void;
  /**
   * Sends a model to the GPU and draws it once, leaving the canvas empty. Returns false when the
   * model was already there.
   */
  prepare: (model: Model, bodyColor: Rgb) => boolean;
  tier: Tier;
};

const TAN_HALF_FOV = 0.2126;
const CAMERA_TILT = 0.12;
const MAX_PIXEL_RATIO = 2;
const LIGHT: Vec = [-0.269, 0.8988, -0.3458];
const SHADOW_TINT = { dark: [0, 0, 0, 0.85], light: [0.07, 0.08, 0.17, 0.5] } as const;
const PENUMBRA = { atFloor: 0.05, perHeight: 0.22 };
const PALING = { lifted: 0.35, within: 0.5 };

const MATERIAL = { bump: 1.3, coat: 0.8, coatRoughness: 0.12, roughness: 0.42 };

/** Fits the entire tray into the host in CSS pixels and preserves the tray aspect ratio. */
export function trayRect(width: number, height: number, tray: Tray) {
  const across = tray.width + 2 * TRAY_MARGIN;
  const down = tray.depth + 2 * TRAY_MARGIN;
  const pxPerUnit = Math.min(width / across, height / down);
  return {
    height: down * pxPerUnit,
    pxPerUnit,
    width: across * pxPerUnit,
    x: (width - across * pxPerUnit) / 2,
    y: (height - down * pxPerUnit) / 2,
  };
}

const ROTATE = `
vec3 rot(vec4 q, vec3 v) { vec3 t = 2.0 * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }`;

const DIE_VS = `#version 300 es
in vec3 aPos; in vec3 aNor; in vec2 aUv;
uniform mat4 uViewProj; uniform vec4 uQ; uniform vec3 uP; uniform float uSize;
out vec3 vPos; out vec3 vNor; out vec2 vUv;
${ROTATE}
void main() {
  vec3 w = rot(uQ, aPos * uSize) + uP;
  vPos = w; vNor = rot(uQ, aNor); vUv = aUv;
  gl_Position = uViewProj * vec4(w, 1.0);
}`;

const DIE_FS = `
precision highp float;
in vec3 vPos; in vec3 vNor; in vec2 vUv;
uniform sampler2D uAtlas;
uniform vec3 uCam, uLight, uBody;
uniform float uRough, uCoat, uCoatRough, uBump, uSmooth;
uniform float uDimmed, uMetal;
uniform vec4 uQ;
uniform vec3 uP;
out vec4 frag;
const float PI = 3.14159265;
const float SLOPE_RANGE = 1.5;
const float TINT = 0.24;
const float METAL_ROUGH = 0.38;
${ROTATE}
// A soft studio: a bright panel up and to the left, warm walls, a grey floor.
vec3 env(vec3 r, float rough) {
  float up = clamp(r.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 base = mix(vec3(0.20, 0.19, 0.18), vec3(0.95, 0.95, 0.97), smoothstep(0.25, 0.9, up));
  float w = mix(0.04, 0.5, rough);
  float panel = smoothstep(1.0 - w * 1.6, 1.0 - w * 0.25, dot(r, normalize(vec3(-0.45, 1.0, -0.35))));
  float rim = smoothstep(0.92 - w, 1.0, dot(r, normalize(vec3(0.9, 0.35, 0.6)))) * 0.6;
  return base * 0.75 + panel * vec3(2.6) + rim * vec3(1.0, 0.96, 0.9);
}
// Metal shows little but its surroundings, so its studio is darker, with windows that have edges.
vec3 hall(vec3 r, vec3 tint) {
  float up = smoothstep(-0.2, 1.0, r.y);
  vec3 walls = mix(vec3(0.05, 0.045, 0.04), vec3(0.42, 0.41, 0.40), up * up);
  float window = smoothstep(0.74, 1.0, dot(r, normalize(vec3(-0.50, 1.0, -0.42))));
  float door = smoothstep(0.78, 1.0, dot(r, normalize(vec3(0.75, 0.62, 0.35))));
  float sky = smoothstep(0.55, 0.0, abs(dot(r, normalize(vec3(0.6, -0.15, 0.78))) + 0.34));
  return walls + window * vec3(0.48, 0.47, 0.45) + sky * vec3(0.34) + door * tint * 1.2;
}
float ggx(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
vec3 schlick(vec3 f0, float c) { return f0 + (1.0 - f0) * pow(1.0 - c, 5.0); }
void main() {
  vec3 ink = texture(uAtlas, vUv).rgb;
  float paper = mix(ink.r, 1.0, uMetal);
  vec3 base = pow(mix(vec3(1.0), uBody, paper), vec3(2.2));
  vec3 n = normalize(mix(normalize(vNor), normalize(vPos - uP), uSmooth));
  vec2 lean = (ink.rg * 255.0 - 128.0) / 127.0 * SLOPE_RANGE * uMetal;
  n = normalize(n + rot(uQ, vec3(lean.x, 0.0, lean.y)));
  // Engraved numerals: the normal leans along the ink's edge on screen.
  vec3 dpx = dFdx(vPos), dpy = dFdy(vPos);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 slope = sign(det) * (dFdx(paper) * r1 + dFdy(paper) * r2);
  n = normalize(abs(det) * n - uBump * 0.002 * slope);
  vec3 v = normalize(uCam - vPos);
  vec3 h = normalize(uLight + v);
  float nl = max(dot(n, uLight), 0.0), nv = max(dot(n, v), 1e-3), nh = max(dot(n, h), 0.0);
  float a = uRough * uRough;
  float k = a * 0.5;
  float vis = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k) * 4.0);
  vec3 fresnel = schlick(vec3(0.04), nv);
  vec3 key = vec3(2.6) * nl;
  vec3 ambient = mix(vec3(0.30, 0.29, 0.28), vec3(0.85), n.y * 0.5 + 0.5) * 0.55;
  vec3 r = reflect(-v, n);
  vec3 col = base * (key / PI + ambient) * (1.0 - fresnel)
    + vec3(ggx(nh, a) * vis * schlick(vec3(0.04), dot(h, v))) * key * 0.9
    + env(r, uRough) * fresnel * 0.55;
  if (uMetal > 0.5) {
    vec3 tint = base / max(max(base.r, base.g), max(base.b, 0.01));
    vec3 silver = mix(vec3(0.20, 0.13, 0.075), vec3(0.96, 0.88, 0.77), smoothstep(0.1, 0.95, ink.b));
    vec3 metal = silver * mix(vec3(1.0), tint, TINT);
    float am = METAL_ROUGH * METAL_ROUGH;
    float spark = ggx(nh, am) * vis * nl;
    col = metal * (hall(r, tint) + vec3(0.16) * nl + spark * 0.54) * mix(0.55, 1.0, ink.b);
  }
#ifdef FULL
  float coat = schlick(vec3(0.04), nv).r * uCoat;
  float ac = uCoatRough * uCoatRough;
  col += vec3(ggx(nh, ac)) * key * coat + env(r, uCoatRough) * coat * 0.7;
#endif
  col = col / (1.0 + max(max(col.r, col.g), col.b) * 0.15);
  float gray = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(gray * 0.55), uDimmed);
  frag = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
}`;

const SHADE_VS = `#version 300 es
in vec4 aPos; uniform mat4 uViewProj;
out vec2 vShade;
void main() {
  vShade = aPos.zw;
  gl_Position = uViewProj * vec4(aPos.x, 0.0, aPos.y, 1.0);
}`;
const SHADE_FS = `
precision highp float;
in vec2 vShade; uniform vec4 uTint;
out vec4 frag;
void main() { frag = uTint * (vShade.y * (1.0 - smoothstep(0.0, 1.0, vShade.x))); }`;

type Program = { program: WebGLProgram; uniform: (name: string) => WebGLUniformLocation | null };
type Uploaded = { atlas: WebGLTexture; count: number; die: WebGLVertexArrayObject };
type Point = [number, number];
type ScreenPoint = { x: number; y: number };

const SUN = (() => {
  const flat = Math.hypot(LIGHT[0], LIGHT[2]);
  return { lean: flat / LIGHT[1], squash: LIGHT[1], x: -LIGHT[0] / flat, z: -LIGHT[2] / flat };
})();

function hullOf<T extends ScreenPoint>(spots: T[]): T[] {
  const sorted = spots.toSorted((a, b) => a.x - b.x || a.y - b.y);
  const chain = (list: T[]) => {
    const kept: T[] = [];
    for (const p of list) {
      while (kept.length >= 2) {
        const o = kept.at(-2)!;
        const a = kept.at(-1)!;
        if ((a.x - o.x) * (p.y - o.y) - (a.y - o.y) * (p.x - o.x) > 1e-9) break;
        kept.pop();
      }
      kept.push(p);
    }
    kept.pop();
    return kept;
  };
  return [...chain(sorted), ...chain(sorted.toReversed())];
}

const normalsOf = (outline: ScreenPoint[]) =>
  outline.map(({ x, y }, index): Point => {
    const next = outline[(index + 1) % outline.length]!;
    const reach = Math.max(Math.hypot(next.x - x, next.y - y), 1e-6);
    return [(next.y - y) / reach, (x - next.x) / reach];
  });

function grown<T extends ScreenPoint>(
  outline: T[],
  normals: Point[],
  offset: (spot: T) => number,
): Point[] {
  return outline.flatMap((spot, index) => {
    const before = normals[(index + outline.length - 1) % outline.length]!;
    const after = normals[index]!;
    const size = Math.max(Math.hypot(before[0] + after[0], before[1] + after[1]), 1e-6);
    const middle: Point = [(before[0] + after[0]) / size, (before[1] + after[1]) / size];
    const out = offset(spot);
    return [before, middle, after].map(([nx, ny]): Point => [spot.x + nx * out, spot.y + ny * out]);
  });
}

function must<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`dice: WebGL gave no ${what}`);
  return value;
}

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const program = must(gl.createProgram(), "program");
  const shaders = ([gl.VERTEX_SHADER, gl.FRAGMENT_SHADER] as const).map((type, index) => {
    const shader = must(gl.createShader(type), "shader");
    gl.shaderSource(shader, index === 0 ? vertex : fragment);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.bindAttribLocation(program, 0, "aPos");
  gl.bindAttribLocation(program, 1, "aNor");
  gl.bindAttribLocation(program, 2, "aUv");
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true && !gl.isContextLost()) {
    const logs = [gl.getProgramInfoLog(program), ...shaders.map((s) => gl.getShaderInfoLog(s))];
    throw new Error(`dice: shader did not link: ${logs.join(" ")}`);
  }
  const locations = new Map<string, WebGLUniformLocation | null>();
  return {
    program,
    uniform: (name) => {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
      return locations.get(name) ?? null;
    },
  };
}

/** Puts the camera just high enough to see the tray's whole depth. */
export function eyeOf(tray: Tray) {
  const height = (tray.depth / 2 + TRAY_MARGIN) / TAN_HALF_FOV;
  const eye: Vec = [0, height, height * CAMERA_TILT];
  return eye;
}

function camera(width: number, height: number, tray: Tray) {
  const rect = trayRect(width, height, tray);
  const eye = eyeOf(tray);
  const size = Math.hypot(...eye);
  const forward: Vec = [0, -eye[1] / size, -eye[2] / size];
  const up: Vec = [0, -forward[2], forward[1]];
  const near = 1;
  const far = 200;
  const sx = rect.height / (width * TAN_HALF_FOV);
  const sy = rect.height / (height * TAN_HALF_FOV);
  const depth = (far + near) / (near - far);
  const along = (axis: Vec) => -(axis[1] * eye[1] + axis[2] * eye[2]);
  const viewProj = new Float32Array([
    sx,
    0,
    0,
    0,
    0,
    sy * up[1],
    -depth * forward[1],
    forward[1],
    0,
    sy * up[2],
    -depth * forward[2],
    forward[2],
    0,
    sy * along(up),
    depth * -along(forward) + (2 * far * near) / (near - far),
    along(forward),
  ]);
  return { eye, viewProj };
}

/** Shares the renderer projection for hit testing and keeps the board interactive between dice. */
export function diceScreen(width: number, height: number, tray: Tray) {
  const { viewProj: m } = camera(width, height, tray);
  const project = ([x, y, z]: Vec): ScreenPoint => {
    const w = m[7]! * y + m[11]! * z + m[15]!;
    return {
      x: ((1 + (m[0]! * x) / w) * width) / 2,
      y: ((1 - (m[5]! * y + m[9]! * z + m[13]!) / w) * height) / 2,
    };
  };
  return {
    atHeight({ x, y }: ScreenPoint, up: number): Vec {
      const across = (2 * x) / width - 1;
      const down = 1 - (2 * y) / height;
      const base = m[7]! * up + m[15]!;
      const depth = (m[5]! * up + m[13]! - down * base) / (down * m[11]! - m[9]!);
      return [(across * (base + m[11]! * depth)) / m[0]!, up, depth];
    },
    outline(pose: Pose): Point[] {
      const { model, position, rotation, size } = pose;
      const corners = model.core.map((corner) =>
        project(add(position, rotate(rotation, scale(corner, size)))),
      );
      const hull = hullOf(corners);
      const pad = project(add(position, [model.rounding * size, 0, 0])).x - project(position).x;
      return grown(hull, normalsOf(hull), () => pad + 1);
    },
    project,
  };
}

function contextOf(canvas: HTMLCanvasElement, forced: Tier | null) {
  const attributes: WebGLContextAttributes = {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  };
  const fast = canvas.getContext("webgl2", { ...attributes, failIfMajorPerformanceCaveat: true });
  const gl = fast ?? canvas.getContext("webgl2", attributes);
  if (gl === null) throw new Error("dice: WebGL2 is not available");
  const { deviceMemory } = navigator as { deviceMemory?: number };
  const weak =
    fast === null ||
    navigator.hardwareConcurrency <= 2 ||
    (deviceMemory !== undefined && deviceMemory <= 2) ||
    (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) < 4096;
  const tier: Tier = forced ?? (weak ? "low" : "full");
  return { gl, tier };
}

export function createRenderer(
  canvas: HTMLCanvasElement,
  { onRestored, tier: forced }: { onRestored: () => void; tier: Tier | null },
): Renderer {
  const { gl, tier } = contextOf(canvas, forced);
  const full = tier === "full";
  const uploaded = new Map<Model, Uploaded>();
  let shades = new Float32Array(1 << 14);
  let shadesUsed = 0;
  let lost = false;

  const build = () => {
    const header = `#version 300 es\n${full ? "#define FULL\n" : ""}`;
    const mesh = must(gl.createVertexArray(), "vertex array");
    const buffer = must(gl.createBuffer(), "buffer");
    gl.bindVertexArray(mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    return {
      die: compile(gl, DIE_VS, header + DIE_FS),
      shade: { ...compile(gl, SHADE_VS, header + SHADE_FS), buffer, mesh },
    };
  };
  let gpu = build();

  const upload = (model: Model): Uploaded => {
    const known = uploaded.get(model);
    if (known !== undefined) return known;
    const { mesh } = model;
    const die = must(gl.createVertexArray(), "vertex array");
    gl.bindVertexArray(die);
    for (const [index, data] of [mesh.positions, mesh.normals, mesh.uvs].entries()) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, index === 2 ? 2 : 3, gl.FLOAT, false, 0, 0);
    }
    const atlas = must(gl.createTexture(), "texture");
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const [stored, format] = model.metal ? [gl.RGB8, gl.RGB] : [gl.R8, gl.RED];
    gl.texImage2D(gl.TEXTURE_2D, 0, stored, format, gl.UNSIGNED_BYTE, model.atlas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const anisotropy = gl.getExtension("EXT_texture_filter_anisotropic");
    if (anisotropy !== null) {
      gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    }
    const made = { atlas, count: mesh.count, die };
    uploaded.set(model, made);
    return made;
  };

  const onLost = (event: Event) => {
    // WARNING: The browser only restores the lost WebGL context if this event is canceled.
    event.preventDefault();
    lost = true;
  };
  const onRestore = () => {
    uploaded.clear();
    gpu = build();
    lost = false;
    onRestored();
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestore);

  const band = (
    rings: Point[][],
    fades: number[],
    strengths: number[][],
    place: (point: Point) => Point,
  ) => {
    const count = rings[0]!.length;
    const needed = shadesUsed + (rings.length - 1) * count * 24;
    if (needed > shades.length) {
      const larger = new Float32Array(Math.max(needed, shades.length * 2));
      larger.set(shades);
      shades = larger;
    }
    const placed = rings.map((ring) => ring.map(place));
    for (let ring = 0; ring + 1 < rings.length; ring += 1)
      for (let index = 0; index < count; index += 1) {
        const next = (index + 1) % count;
        for (const [r, i] of [
          [ring, index],
          [ring + 1, index],
          [ring + 1, next],
          [ring, index],
          [ring + 1, next],
          [ring, next],
        ] as const) {
          const [x, z] = placed[r]![i]!;
          shades[shadesUsed] = x;
          shades[shadesUsed + 1] = z;
          shades[shadesUsed + 2] = fades[r]!;
          shades[shadesUsed + 3] = strengths[r]![i]!;
          shadesUsed += 4;
        }
      }
  };

  const cast = (corners: Vec[], rounding: number, bottom: number) => {
    const outline = hullOf(
      corners.map(([x, y, z]) => ({
        soft: PENUMBRA.atFloor + PENUMBRA.perHeight * (y - rounding),
        strength:
          1 / ((1 + PALING.lifted * bottom) * (1 + PALING.within * (y - rounding - bottom))),
        x: (x * SUN.x + z * SUN.z + y * SUN.lean) * SUN.squash,
        y: z * SUN.x - x * SUN.z,
      })),
    );
    const normals = normalsOf(outline);
    const share = 1 / outline.length;
    let [x, y, soft, strength] = [0, 0, 0, 0];
    for (const spot of outline) {
      x += spot.x * share;
      y += spot.y * share;
      soft += spot.soft * share;
      strength += spot.strength * share;
    }
    const strengths = outline.flatMap((spot) => [spot.strength, spot.strength, spot.strength]);
    const depth =
      rounding +
      Math.min(
        ...outline.map((spot, index) => {
          const [nx, ny] = normals[index]!;
          return (spot.x - x) * nx + (spot.y - y) * ny;
        }),
      );
    band(
      [
        outline.flatMap((): Point[] => [
          [x, y],
          [x, y],
          [x, y],
        ]),
        grown(outline, normals, () => rounding),
        grown(outline, normals, (spot) => rounding + spot.soft / 2),
      ],
      [0.5 - depth / soft, 0.5, 1],
      [strengths.map(() => strength), strengths, strengths],
      ([along, across]) => [
        (SUN.x * along) / SUN.squash - SUN.z * across,
        (SUN.z * along) / SUN.squash + SUN.x * across,
      ],
    );
  };

  const draw = (poses: Pose[], tray: Tray, bodyColor: Rgb, dark: boolean) => {
    if (lost) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = full ? Math.min(globalThis.devicePixelRatio, MAX_PIXEL_RATIO) : 1;
    const pixels = [Math.round(width * ratio), Math.round(height * ratio)] as const;
    if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) {
      [canvas.width, canvas.height] = pixels;
    }
    gl.activeTexture(gl.TEXTURE0);

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const { eye, viewProj } = camera(width, height, tray);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    const { program, uniform } = gpu.die;
    gl.useProgram(program);
    gl.uniformMatrix4fv(uniform("uViewProj"), false, viewProj);
    gl.uniform3fv(uniform("uCam"), eye);
    gl.uniform3fv(uniform("uLight"), LIGHT);
    gl.uniform1f(uniform("uRough"), MATERIAL.roughness);
    gl.uniform1f(uniform("uCoatRough"), MATERIAL.coatRoughness);
    gl.uniform1f(uniform("uBump"), MATERIAL.bump);
    gl.uniform1i(uniform("uAtlas"), 0);
    for (const pose of poses) {
      const model = upload(pose.model);
      gl.bindVertexArray(model.die);
      gl.bindTexture(gl.TEXTURE_2D, model.atlas);
      gl.uniform3fv(uniform("uBody"), pose.color ?? bodyColor);
      gl.uniform4fv(uniform("uQ"), pose.rotation);
      gl.uniform3fv(uniform("uP"), pose.position);
      gl.uniform1f(uniform("uSize"), pose.size);
      gl.uniform1f(uniform("uDimmed"), pose.dimmed);
      gl.uniform1f(uniform("uCoat"), MATERIAL.coat * pose.model.coat);
      gl.uniform1f(uniform("uSmooth"), pose.model.smooth);
      gl.uniform1f(uniform("uMetal"), Number(pose.model.metal));
      gl.drawArrays(gl.TRIANGLES, 0, model.count);
    }
    gl.disable(gl.CULL_FACE);

    gl.depthMask(false);
    gl.enable(gl.BLEND);
    const [red, green, blue, alpha] = dark ? SHADOW_TINT.dark : SHADOW_TINT.light;
    const shaded = poses.map((pose) => {
      const corners = pose.model.core.map((corner) =>
        add(rotate(pose.rotation, scale(corner, pose.size)), pose.position),
      );
      const rounding = pose.model.rounding * pose.size;
      const bottom = Math.max(0, Math.min(...corners.map((corner) => corner[1])) - rounding);
      return { bottom, corners, rounding };
    });

    shadesUsed = 0;
    for (const { bottom, corners, rounding } of shaded) cast(corners, rounding, bottom);
    gl.useProgram(gpu.shade.program);
    gl.bindVertexArray(gpu.shade.mesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.shade.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, shades, gl.DYNAMIC_DRAW, 0, shadesUsed);
    gl.uniformMatrix4fv(gpu.shade.uniform("uViewProj"), false, viewProj);
    gl.uniform4f(gpu.shade.uniform("uTint"), red * alpha, green * alpha, blue * alpha, alpha);
    gl.blendEquation(gl.MAX);
    gl.drawArrays(gl.TRIANGLES, 0, shadesUsed / 4);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  };

  return {
    dispose: () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestore);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
    draw,
    prepare: (model, bodyColor) => {
      if (lost || uploaded.has(model)) return false;
      draw(
        [{ dimmed: 0, model, position: [0, 0, 0], rotation: [0, 0, 0, 1], size: 1 }],
        BASE_TRAY,
        bodyColor,
        false,
      );
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      return true;
    },
    tier,
  };
}
