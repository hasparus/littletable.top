import type { Face, Solid } from "./dice-solids";

import { add, length, normalize, scale, type Vec } from "./dice-math";

const RADIUS = 0.88;
const ROUNDING = 0.06;
// WARNING: Keep the flat band on the rim thin. A wider band lets the coin come to rest standing up.
const HALF_BAND = 0.005;

// WARNING: Halve the angles of a square here. Math.cos and Math.sin can vary across engines.
function circle(count = 32) {
  let points: Vec[] = [
    [1, 0, 0],
    [0, 0, 1],
    [-1, 0, 0],
    [0, 0, -1],
  ];
  while (points.length < count)
    points = points.flatMap((point, i) => [
      point,
      normalize(add(point, points[(i + 1) % points.length]!)),
    ]);
  return points;
}

function rimFace(around: Vec[], i: number) {
  const count = around.length;
  const next = (i + 1) % count;
  const middle = scale(add(around[i]!, around[next]!), 0.5);
  return {
    center: scale(middle, RADIUS),
    normal: normalize(middle),
    verts: [i, next, count + next, count + i],
  } satisfies Face;
}

const finer = (radii: number[]) =>
  radii.flatMap((radius, i) => {
    const [before, next, after] = [-1, 1, 2].map((step) => radii.at((i + step) % radii.length)!);
    return [radius, (9 * (radius + next!) - before! - after!) / 16];
  });

const ring = (around: Vec[], radii: number[], y: number, inset = 0) =>
  around.map((point, i) => add(scale(point, radii[i]! - inset), [0, y, 0]));

/**
 * A flat coin with 1 and 2 on its faces. The rim has no value, so its faces have no feature.
 * Throws simulate a round coin. Only the renderer passes the outline of a
 * hammered edge, as shares of the radius.
 */
export function coin(outline?: number[]) {
  const around = circle(outline && 2 * outline.length);
  const radii = outline ? finer(outline).map((share) => share * RADIUS) : around.map(() => RADIUS);
  const inradius = HALF_BAND + ROUNDING;
  const verts = [...ring(around, radii, inradius), ...ring(around, radii, -inradius)];
  const core = [
    ...ring(around, radii, HALF_BAND, ROUNDING),
    ...ring(around, radii, -HALF_BAND, ROUNDING),
  ];
  const sides = [1, -1].map(
    (y, side) =>
      ({
        center: [0, y * inradius, 0],
        normal: [0, y, 0],
        verts: around.map((_, i) => side * around.length + i),
      }) satisfies Face,
  );
  const up: Vec = [0, 0, -1];
  const rimUp: Vec = [0, 1, 0];
  return {
    ball: false,
    core,
    faces: [...sides, ...around.map((_, i) => rimFace(around, i))],
    faceUp: [...sides.map(() => up), ...around.map(() => rimUp)],
    features: sides.map((face, side) => ({
      dir: face.normal,
      ring: face.verts.map((v) => verts[v]!),
      text: String(2 - side),
      up,
      value: 2 - side,
    })),
    feet: core.filter((_, i) => i % 2 === 0),
    inradius,
    kind: "d2",
    r: ROUNDING,
    radius: Math.max(...core.map(length)) + ROUNDING,
    verts,
  } satisfies Solid;
}
