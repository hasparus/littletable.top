import { coin } from "./dice-coin";
import {
  add,
  cross,
  dot,
  length,
  normalize,
  scale,
  sub,
  rotate,
  type Quat,
  type Vec,
} from "./dice-math";

export type DieKind = "d2" | "d4" | "d6" | "d8" | "d10" | "d12" | "d20" | "d100";

export type Face = { center: Vec; normal: Vec; verts: number[] };

/**
 * The face or d4 corner that shows its value when dir points straight up in model space.
 * Numbered faces come first in a solid's faces, in the order of its features.
 */
export type Feature = { dir: Vec; ring: Vec[]; text: string; up: Vec | null; value: number };

export type Solid = {
  /** Rolls as a sphere of radius inradius. */
  ball: boolean;
  core: Vec[];
  faces: Face[];
  /** Up vector of the numeral in each face plane. */
  faceUp: Vec[];
  features: Feature[];
  /** Core points tested against the floor. The coin skips every other one to halve that cost. */
  feet: Vec[];
  inradius: number;
  kind: DieKind;
  /** Radius of the ball swept over the core to round the edges. */
  r: number;
  /** Circumradius including the rounding. */
  radius: number;
  verts: Vec[];
};

const SQRT5 = Math.sqrt(5);
const PHI = (1 + SQRT5) / 2;
const COS36 = (1 + SQRT5) / 4;
const SIN36 = Math.sqrt(10 - 2 * SQRT5) / 4;
const COS72 = (SQRT5 - 1) / 4;
const SIN72 = Math.sqrt(10 + 2 * SQRT5) / 4;
const RING: [number, number][] = [
  [1, 0],
  [COS36, SIN36],
  [COS72, SIN72],
  [-COS72, SIN72],
  [-COS36, SIN36],
  [-1, 0],
  [-COS36, -SIN36],
  [-COS72, -SIN72],
  [COS72, -SIN72],
  [COS36, -SIN36],
];
const D10_RING_HEIGHT = 0.105;

type Polyhedron = Exclude<DieKind, "d2" | "d100">;
const SIZE: Record<Polyhedron, number> = {
  d4: 1.05,
  d6: 0.92,
  d8: 0.98,
  d10: 0.98,
  d12: 0.98,
  d20: 1,
};
const ROUNDING: Record<Polyhedron, number> = {
  d4: 0.13,
  d6: 0.17,
  d8: 0.11,
  d10: 0.09,
  d12: 0.08,
  d20: 0.07,
};
const BALL = { faces: 100, r: 0.035, size: 1.2 };
// WARNING: Use literal cos and sin of the golden angle π(3 − √5). Math.cos and Math.sin can vary across engines.
const GOLDEN: [number, number] = [-0.7373688780783197, 0.6754902942615238];

const SIGNS = [1, -1];
const cube = (): Vec[] =>
  SIGNS.flatMap((x) => SIGNS.flatMap((y) => SIGNS.map((z): Vec => [x, y, z])));

function sharpVerts(kind: Polyhedron): Vec[] {
  switch (kind) {
    case "d4": {
      return [
        [1, 1, 1],
        [1, -1, -1],
        [-1, 1, -1],
        [-1, -1, 1],
      ];
    }
    case "d6": {
      return cube();
    }
    case "d8": {
      return [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
      ];
    }
    case "d10": {
      const apex = (D10_RING_HEIGHT * (1 + COS36)) / (1 - COS36);
      return [
        [0, apex, 0],
        [0, -apex, 0],
        ...RING.map(([c, s], k): Vec => [c, k % 2 === 0 ? D10_RING_HEIGHT : -D10_RING_HEIGHT, s]),
      ];
    }
    case "d12": {
      return [
        ...cube(),
        ...SIGNS.flatMap((a) =>
          SIGNS.flatMap((b): Vec[] => [
            [0, a / PHI, b * PHI],
            [a / PHI, b * PHI, 0],
            [a * PHI, 0, b / PHI],
          ]),
        ),
      ];
    }
    case "d20": {
      return SIGNS.flatMap((a) =>
        SIGNS.flatMap((b): Vec[] => [
          [0, a, b * PHI],
          [a, b * PHI, 0],
          [a * PHI, 0, b],
        ]),
      );
    }
  }
}

export function pseudoAngle(x: number, y: number): number {
  const p = y / (Math.abs(x) + Math.abs(y));
  if (x < 0) return 2 - p;
  return p < 0 ? 4 + p : p;
}

const EPSILON = 1e-9;

function facesOf(verts: Vec[]): Face[] {
  const faces: Face[] = [];
  const count = verts.length;
  for (let i = 0; i < count; i += 1)
    for (let j = i + 1; j < count; j += 1)
      for (let k = j + 1; k < count; k += 1) {
        const c = cross(sub(verts[j]!, verts[i]!), sub(verts[k]!, verts[i]!));
        if (length(c) < EPSILON) continue;
        const raw = normalize(c);
        const normal = dot(raw, verts[i]!) < 0 ? scale(raw, -1) : raw;
        const offset = dot(normal, verts[i]!);
        if (!verts.every((v) => dot(normal, v) <= offset + EPSILON)) continue;
        if (faces.some((face) => dot(face.normal, normal) > 1 - EPSILON)) continue;
        const on = verts.flatMap((v, index) =>
          Math.abs(dot(normal, v) - offset) < 1e-7 ? [index] : [],
        );
        let sum: Vec = [0, 0, 0];
        for (const index of on) sum = add(sum, verts[index]!);
        const center = scale(sum, 1 / on.length);
        const ref = normalize(sub(verts[on[0]!]!, center));
        const side = cross(normal, ref);
        const angle = (index: number) => {
          const d = sub(verts[index]!, center);
          return pseudoAngle(dot(d, ref), dot(d, side));
        };
        const ordered = [...on];
        ordered.sort((a, b) => angle(a) - angle(b));
        faces.push({ center, normal, verts: ordered });
      }
  return faces;
}

type Label = { text: string; value: number };

function faceLabels(kind: DieKind, faces: Face[]): Label[] {
  const labels: Label[] = Array.from({ length: faces.length });
  const taken = new Set<number>();
  const label = (k: number): [Label, Label] => {
    if (kind === "d10")
      return [
        { text: String(k), value: k === 0 ? 10 : k },
        { text: String(9 - k), value: 9 - k === 0 ? 10 : 9 - k },
      ];
    return [
      { text: String(k + 1), value: k + 1 },
      { text: String(faces.length - k), value: faces.length - k },
    ];
  };
  let next = 0;
  for (const [i, face] of faces.entries()) {
    if (taken.has(i)) continue;
    const j = faces.findIndex((other) => dot(other.normal, face.normal) < -1 + EPSILON);
    taken.add(i).add(j);
    [labels[i], labels[j]] = label(next);
    next += 1;
  }
  return labels;
}

function numeralUp(kind: DieKind, verts: Vec[], face: Face): Vec {
  const first = verts[face.verts[0]!]!;
  let toward = first;
  if (kind === "d6") toward = scale(add(first, verts[face.verts[1]!]!), 0.5);
  if (kind === "d10")
    for (const index of face.verts)
      if (Math.abs(verts[index]![1]) > Math.abs(toward[1])) toward = verts[index]!;
  const up = sub(toward, face.center);
  return normalize(sub(up, scale(face.normal, dot(up, face.normal))));
}

function spiral(): Vec[] {
  let [c, s] = [1, 0];
  return Array.from({ length: BALL.faces }, (_, i): Vec => {
    const y = 1 - (2 * i + 1) / BALL.faces;
    const ring = Math.sqrt(1 - y * y);
    const at: Vec = [ring * c, y, ring * s];
    const turned = normalize([c * GOLDEN[0] - s * GOLDEN[1], 0, c * GOLDEN[1] + s * GOLDEN[0]]);
    [c, s] = [turned[0], turned[2]];
    return at;
  });
}

function ballFaces(normals: Vec[]): { faces: Face[]; verts: Vec[] } {
  const count = normals.length;
  const verts: Vec[] = [];
  const around: number[][] = normals.map(() => []);
  for (let i = 0; i < count; i += 1)
    for (let j = i + 1; j < count; j += 1)
      for (let k = j + 1; k < count; k += 1) {
        const across = cross(sub(normals[j]!, normals[i]!), sub(normals[k]!, normals[i]!));
        const offset = dot(across, normals[i]!);
        let above = false;
        let below = false;
        for (let other = 0; other < count && !(above && below); other += 1) {
          if (other === i || other === j || other === k) continue;
          if (dot(across, normals[other]!) > offset) above = true;
          else below = true;
        }
        if (above && below) continue;
        for (const face of [i, j, k]) around[face]!.push(verts.length);
        verts.push(scale(across, 1 / offset));
      }
  const faces = normals.map((normal, index): Face => {
    const on = around[index]!;
    let sum: Vec = [0, 0, 0];
    for (const v of on) sum = add(sum, verts[v]!);
    const center = scale(sum, 1 / on.length);
    const ref = normalize(sub(verts[on[0]!]!, center));
    const side = cross(normal, ref);
    const angle = (v: number) => {
      const d = sub(verts[v]!, center);
      return pseudoAngle(dot(d, ref), dot(d, side));
    };
    const ordered = [...on];
    ordered.sort((a, b) => angle(a) - angle(b));
    return { center, normal, verts: ordered };
  });
  return { faces, verts };
}

function ball(): Solid {
  const unit = ballFaces(spiral());
  const verts = unit.verts.map((v) => scale(v, BALL.size));
  const faces = unit.faces.map((face) => ({ ...face, center: scale(face.center, BALL.size) }));
  const r = BALL.r * BALL.size;
  const core = verts.map((v) => scale(v, (BALL.size - r) / BALL.size));
  const faceUp = faces.map(({ normal }) => normalize(sub([0, 1, 0], scale(normal, normal[1]))));
  return {
    ball: true,
    core,
    faces,
    faceUp,
    features: faces.map((face, i) => {
      const value = ((i * 37) % BALL.faces) + 1;
      return {
        dir: face.normal,
        ring: face.verts.map((v) => verts[v]!),
        text: String(value),
        up: faceUp[i]!,
        value,
      };
    }),
    feet: core,
    inradius: BALL.size,
    kind: "d100",
    r,
    radius: Math.max(...core.map(length)) + r,
    verts,
  };
}

const solids = new Map<DieKind, Solid>();

export function solid(kind: DieKind): Solid {
  const known = solids.get(kind);
  if (known !== undefined) return known;
  if (kind === "d2" || kind === "d100") {
    const made = kind === "d2" ? coin() : ball();
    solids.set(kind, made);
    return made;
  }
  const raw = sharpVerts(kind);
  const reach = Math.max(...raw.map(length));
  const verts = raw.map((v) => scale(v, SIZE[kind] / reach));
  const faces = facesOf(verts);
  const inradius = dot(faces[0]!.normal, faces[0]!.center);
  const r = ROUNDING[kind] * SIZE[kind];
  const core = verts.map((v) => scale(v, (inradius - r) / inradius));
  const faceUp = faces.map((face) => numeralUp(kind, verts, face));
  const labels = kind === "d4" ? [] : faceLabels(kind, faces);
  const features: Feature[] =
    kind === "d4"
      ? verts.map((v, i) => ({
          dir: normalize(v),
          ring: verts.filter((_, j) => j !== i),
          text: String(i + 1),
          up: null,
          value: i + 1,
        }))
      : faces.map((face, i) => ({
          ...labels[i]!,
          dir: face.normal,
          ring: face.verts.map((v) => verts[v]!),
          up: faceUp[i]!,
        }));
  const made: Solid = {
    ball: false,
    core,
    faces,
    faceUp,
    features,
    feet: core,
    inradius,
    kind,
    r,
    radius: Math.max(...core.map(length)) + r,
    verts,
  };
  solids.set(kind, made);
  return made;
}

export function landedFeature(shape: Solid, rotation: Quat) {
  let best = shape.features[0]!;
  let height = -2;
  for (const feature of shape.features) {
    const y = rotate(rotation, feature.dir)[1];
    if (y > height) [height, best] = [y, feature];
  }
  return best;
}
