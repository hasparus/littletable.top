import type { DiceLaunch } from "../../src/dice-notation";

import {
  add,
  cross,
  dot,
  generator,
  length,
  multiply,
  normalize,
  normalizeQuat,
  type Quat,
  randomRotation,
  rotate,
  rotationBetween,
  scale,
  sub,
  type Vec,
} from "./dice-math";
import { type DieKind, solid, type Solid } from "./dice-solids";
import { DT, fallingSpeed, reboundSpeed } from "./table-physics";

export { FPS } from "./table-physics";

/** Tray size in die units. X goes across the screen, z goes down, and y goes up. */
export type Tray = { depth: number; width: number };
/** The smallest tray, used as is for rolls that carry no aspect. */
export const BASE_TRAY: Tray = { depth: 14, width: 10 };
/** The space the renderer keeps around the tray, in die units. */
export const TRAY_MARGIN = 0.4;
export const FLICK_SPEED = 16;
const ITERATIONS = 8;
const FLOOR_FRICTION = 0.45;
const PRESSED_FRICTION = 0.06;
const DICE_RESTITUTION = 0.4;
const SLOP = 0.005;
const BAUMGARTE = 0.25;
// WARNING: Use literal damping factors per substep. Math.pow can vary across engines.
const LINEAR_DAMPING = 0.9992;
const ANGULAR_DAMPING = 0.9985;
const ROLLING_DAMPING = 0.998;
const BALL_DRAG = 14;
const SLEEP_SPEED2 = 0.04;
const SLEEP_SPIN2 = 0.04;
const SLEEP_SECONDS = 0.2;
const CROWD = 20;
const SMALLEST_BALL = 1;
const FLAT = 0.9994;
const COIN_LEAN = 0.3;
const COIN_TIP = 6;
const COIN_TOSS = { rise: 20, flip: 18, flipSpread: 12, wobble: 5 };

export type Body = {
  angular: Vec;
  asleep: boolean;
  ball: boolean;
  invInertia: number;
  position: Vec;
  rotation: Quat;
  size: number;
  solid: Solid;
  sphere: number;
  still: number;
  velocity: Vec;
};

type Contact = {
  arm: Vec;
  body: number;
  depth: number;
  floor: boolean;
  friction: Vec;
  impulse: number;
  normal: Vec;
  target: number;
};

type Pair = { a: number; b: number; depth: number; impulse: number; normal: Vec; target: number };

type Wall = { normal: Vec; offset: number };
const UP: Vec = [0, 1, 0];

/**
 * Grows the base tray along one side until the tray and its margin have the given width-to-height
 * ratio. The thrower's screen then shows the dice at the same size as the base tray would.
 */
export function trayOf(aspect?: number) {
  if (aspect === undefined) return BASE_TRAY;
  const across = BASE_TRAY.width + 2 * TRAY_MARGIN;
  const down = BASE_TRAY.depth + 2 * TRAY_MARGIN;
  return aspect >= across / down
    ? { depth: BASE_TRAY.depth, width: down * aspect - 2 * TRAY_MARGIN }
    : { depth: across / aspect - 2 * TRAY_MARGIN, width: BASE_TRAY.width };
}

/** How far from the centre a flicked die may start, in die units. */
export const flickReach = ({ depth, width }: Tray) => ({ x: width / 2 - 1.3, z: depth / 2 - 1.3 });

export function wallsOf({ depth, width }: Tray) {
  const walls: Wall[] = [
    { normal: [1, 0, 0], offset: -width / 2 },
    { normal: [-1, 0, 0], offset: -width / 2 },
    { normal: [0, 0, 1], offset: -depth / 2 },
    { normal: [0, 0, -1], offset: -depth / 2 },
  ];
  return walls;
}

function sphereOf(shape: Solid): number {
  if (shape.ball) return shape.inradius;
  return shape.kind === "d4" ? shape.radius * 0.72 : shape.radius * 0.93;
}

export function ballSize(kinds: DieKind[]): number {
  let balls = 0;
  let others = 0;
  for (const kind of kinds) {
    const shape = solid(kind);
    if (shape.ball) balls += 1;
    else others += sphereOf(shape) * sphereOf(shape);
  }
  if (balls === 0) return 1;
  const radius = Math.max(SMALLEST_BALL, Math.sqrt(Math.max(CROWD - others, 0) / balls));
  return Math.min(1, radius / solid("d100").inradius);
}

function tossCoin(random: () => number, velocity: Vec) {
  const yaw = normalizeQuat([0, random() - 0.5, 0, 1]);
  const flip = COIN_TOSS.flip + random() * COIN_TOSS.flipSpread;
  const wobble: Vec = [random() - 0.5, random() - 0.5, random() - 0.5];
  return {
    angular: add(scale(normalize(cross(UP, velocity)), flip), scale(wobble, COIN_TOSS.wobble)),
    rotation: random() < 0.5 ? yaw : multiply(yaw, [1, 0, 0, 0]),
    velocity: [velocity[0], COIN_TOSS.rise, velocity[2]] satisfies Vec,
  };
}

const coinUp = (body: Body) => rotate(body.rotation, UP);

/** A coin can stop moving while it stands on its rim, before it falls on a face. */
export const standsOnRim = (body: Body) =>
  body.solid.kind === "d2" && Math.abs(coinUp(body)[1]) < COIN_LEAN;

function tipCoin(body: Body) {
  const up = coinUp(body);
  const fall = normalize(cross(scale(up, up[1] < 0 ? -1 : 1), UP));
  body.angular = add(body.angular, scale(fall, COIN_TIP * DT));
}

function inertiaOf(shape: Solid, size: number) {
  if (shape.kind === "d2") return 0.3 * shape.radius * shape.radius;
  const mean = ((shape.inradius + shape.radius) / 2) * size;
  return 0.4 * mean * mean;
}

function spawn(kinds: DieKind[], seed: number, tray: Tray): Body[] {
  const random = generator(seed);
  const ball = ballSize(kinds);
  return kinds.map((kind, i) => {
    const shape = solid(kind);
    const size = shape.ball ? ball : 1;
    const column = i % 3;
    const layer = Math.floor(i / 3);
    const position: Vec = [
      tray.width / 2 - 1.3 - column * 1.6 - random() * 0.4,
      2.2 + (layer % 3) * 1.9 + random() * 0.6,
      tray.depth / 2 - 1.4 - Math.floor(layer / 3) * 1.7 - random() * 0.4,
    ];
    const speed = 9 + random() * 5;
    const sideways = 0.35 + random() * 0.35;
    // WARNING: Speed must grow with the tray, or the dice bunch up in the corner they start from.
    const velocity: Vec = [
      -speed * sideways * (tray.width / BASE_TRAY.width),
      -1 - random() * 2,
      -speed * (tray.depth / BASE_TRAY.depth),
    ];
    const angular: Vec = [(random() - 0.5) * 36, (random() - 0.5) * 36, (random() - 0.5) * 36];
    return {
      angular,
      asleep: false,
      ball: shape.ball,
      invInertia: 1 / inertiaOf(shape, size),
      position,
      rotation: randomRotation(random),
      size,
      solid: shape,
      sphere: sphereOf(shape) * size,
      still: 0,
      velocity,
      ...(kind === "d2" && tossCoin(random, velocity)),
    };
  });
}

function floorContacts(body: Body, index: number, contacts: Contact[]) {
  if (body.ball) {
    const distance = body.position[1] - body.sphere;
    if (distance > SLOP) return;
    const speed = body.velocity[1];
    contacts.push({
      arm: [0, -body.sphere, 0],
      body: index,
      depth: -distance,
      floor: true,
      friction: [0, 0, 0],
      impulse: 0,
      normal: UP,
      target: reboundSpeed(speed),
    });
    return;
  }
  for (const corner of body.solid.feet) {
    const arm = rotate(body.rotation, corner);
    const point = add(body.position, arm);
    const distance = point[1] - body.solid.r;
    if (distance > SLOP) continue;
    const reach = sub(arm, scale(UP, body.solid.r));
    const speed = dot(add(body.velocity, cross(body.angular, reach)), UP);
    contacts.push({
      arm: reach,
      body: index,
      depth: -distance,
      floor: true,
      friction: [0, 0, 0],
      impulse: 0,
      normal: UP,
      target: reboundSpeed(speed),
    });
  }
}

function wallContacts(body: Body, index: number, walls: Wall[], contacts: Contact[]) {
  for (const wall of walls) {
    const distance = dot(wall.normal, body.position) - wall.offset - body.sphere;
    if (distance > SLOP) continue;
    const speed = dot(body.velocity, wall.normal);
    contacts.push({
      arm: [0, 0, 0],
      body: index,
      depth: -distance,
      floor: false,
      friction: [0, 0, 0],
      impulse: 0,
      normal: wall.normal,
      target: reboundSpeed(speed),
    });
  }
}

function pairsOf(bodies: Body[]): Pair[] {
  const pairs: Pair[] = [];
  for (let a = 0; a < bodies.length; a += 1)
    for (let b = a + 1; b < bodies.length; b += 1) {
      const first = bodies[a]!;
      const second = bodies[b]!;
      if (first.asleep && second.asleep) continue;
      const between = sub(second.position, first.position);
      const distance = length(between);
      const reach = first.sphere + second.sphere;
      if (distance >= reach || distance === 0) continue;
      const normal = scale(between, 1 / distance);
      const speed = dot(sub(second.velocity, first.velocity), normal);
      const depth = reach - distance;
      if ((first.asleep || second.asleep) && speed > -0.1 && depth < 4 * SLOP) continue;
      for (const body of [first, second])
        if (body.asleep) {
          body.asleep = false;
          body.still = 0;
        }
      pairs.push({
        a,
        b,
        depth,
        impulse: 0,
        normal,
        target: reboundSpeed(speed, DICE_RESTITUTION),
      });
    }
  return pairs;
}

function solveContact(contact: Contact, body: Body, pressed: boolean) {
  const speed = dot(add(body.velocity, cross(body.angular, contact.arm)), contact.normal);
  const armCross = cross(contact.arm, contact.normal);
  const mass = 1 + body.invInertia * dot(armCross, armCross);
  const bias = (BAUMGARTE / DT) * Math.max(contact.depth - SLOP, 0);
  const total = Math.max(contact.impulse + (Math.max(contact.target, bias) - speed) / mass, 0);
  const change = total - contact.impulse;
  contact.impulse = total;
  body.velocity = add(body.velocity, scale(contact.normal, change));
  body.angular = add(body.angular, scale(armCross, body.invInertia * change));
  if (!contact.floor) return;
  const point = add(body.velocity, cross(body.angular, contact.arm));
  const slide = sub(point, scale(contact.normal, dot(point, contact.normal)));
  const slideSpeed = length(slide);
  if (slideSpeed < EPSILON) return;
  const along = scale(slide, 1 / slideSpeed);
  const alongCross = cross(contact.arm, along);
  const alongMass = 1 + body.invInertia * dot(alongCross, alongCross);
  let friction = add(contact.friction, scale(along, -slideSpeed / alongMass));
  const cap = (pressed ? PRESSED_FRICTION : FLOOR_FRICTION) * contact.impulse;
  const frictionSize = length(friction);
  if (frictionSize > cap) friction = scale(friction, cap / frictionSize);
  const delta = sub(friction, contact.friction);
  contact.friction = friction;
  body.velocity = add(body.velocity, delta);
  body.angular = add(body.angular, scale(cross(contact.arm, delta), body.invInertia));
}

const EPSILON = 1e-9;

function solvePair(pair: Pair, first: Body, second: Body) {
  const speed = dot(sub(second.velocity, first.velocity), pair.normal);
  const bias = (BAUMGARTE / DT) * Math.max(pair.depth - SLOP, 0);
  const total = Math.max(pair.impulse + (Math.max(pair.target, bias) - speed) / 2, 0);
  const change = total - pair.impulse;
  pair.impulse = total;
  first.velocity = sub(first.velocity, scale(pair.normal, change));
  second.velocity = add(second.velocity, scale(pair.normal, change));
}

/** The hardest landing on the floor by what hit it, because metal and plastic sound different. */
export type Impact = { metal: number; plastic: number };
export const silence = (): Impact => ({ metal: 0, plastic: 0 });

export function step(bodies: Body[], walls: Wall[]) {
  const contacts: Contact[] = [];
  for (const [index, body] of bodies.entries()) {
    if (body.asleep) continue;
    body.velocity = [body.velocity[0], fallingSpeed(body.velocity[1]), body.velocity[2]];
    wallContacts(body, index, walls, contacts);
    floorContacts(body, index, contacts);
  }
  const pairs = pairsOf(bodies);
  // WARNING: Disable floor friction for pressed dice so they cannot balance against a wall or another die.
  const pressed = new Set<number>();
  for (const contact of contacts) if (!contact.floor) pressed.add(contact.body);
  for (const pair of pairs) pressed.add(pair.a).add(pair.b);
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    for (const contact of contacts)
      solveContact(contact, bodies[contact.body]!, pressed.has(contact.body));
    for (const pair of pairs) solvePair(pair, bodies[pair.a]!, bodies[pair.b]!);
  }
  const onFloor = new Set(
    contacts.filter((contact) => contact.floor).map((contact) => contact.body),
  );
  for (const [index, body] of bodies.entries()) {
    if (body.asleep) continue;
    body.position = add(body.position, scale(body.velocity, DT));
    const half = 0.5 * DT;
    const spin: Quat = [body.angular[0] * half, body.angular[1] * half, body.angular[2] * half, 0];
    const turn = multiply(spin, body.rotation);
    body.rotation = normalizeQuat([
      body.rotation[0] + turn[0],
      body.rotation[1] + turn[1],
      body.rotation[2] + turn[2],
      body.rotation[3] + turn[3],
    ]);
    body.velocity = scale(body.velocity, LINEAR_DAMPING);
    body.angular = scale(
      body.angular,
      onFloor.has(index) ? ANGULAR_DAMPING * ROLLING_DAMPING : ANGULAR_DAMPING,
    );
    if (body.ball && onFloor.has(index)) {
      const spin = length(body.angular);
      body.angular =
        spin > BALL_DRAG * DT ? scale(body.angular, 1 - (BALL_DRAG * DT) / spin) : [0, 0, 0];
    }
    if (onFloor.has(index) && standsOnRim(body)) tipCoin(body);
    const calm =
      dot(body.velocity, body.velocity) < SLEEP_SPEED2 &&
      dot(body.angular, body.angular) < SLEEP_SPIN2 &&
      onFloor.has(index) &&
      !standsOnRim(body) &&
      (body.ball ||
        body.solid.faces.some((face) => rotate(body.rotation, face.normal)[1] <= -FLAT));
    body.still = calm ? body.still + DT : 0;
    if (body.still >= SLEEP_SECONDS) {
      body.asleep = true;
      body.velocity = [0, 0, 0];
      body.angular = [0, 0, 0];
    }
  }
  const impact = silence();
  for (const contact of contacts) {
    if (!contact.floor || contact.impulse <= 0) continue;
    const material = bodies[contact.body]!.solid.kind === "d2" ? "metal" : "plastic";
    impact[material] = Math.max(impact[material], contact.target);
  }
  return impact;
}

export const flickHeight = (sphere: number) => sphere + 0.9;

export function liftedRotation(original: Pick<Body, "position" | "rotation">, position: Vec) {
  const [x, , z] = sub(position, original.position);
  const tilt = rotationBetween(UP, normalize([-x * 0.09, 1, -z * 0.09]));
  return multiply(tilt, original.rotation);
}

export function createBodies(
  kinds: DieKind[],
  seed: number,
  tray: Tray,
  launch?: DiceLaunch,
  picked?: Body,
) {
  const bodies = spawn(kinds, seed, tray);
  const die = bodies[0];
  if (die && picked) {
    const { size } = picked;
    die.rotation = picked.rotation;
    die.invInertia *= (die.size / size) ** 2;
    die.sphere *= size / die.size;
    die.size = size;
  }
  if (launch && die && bodies.length === 1) {
    const reach = flickReach(tray);
    die.position = [launch.x * reach.x, flickHeight(die.sphere), launch.z * reach.z];
    if (picked) die.rotation = liftedRotation(picked, die.position);
    die.velocity = [
      launch.vx * FLICK_SPEED,
      die.solid.kind === "d2" ? COIN_TOSS.rise : 2,
      launch.vz * FLICK_SPEED,
    ];
  }
  return bodies;
}
