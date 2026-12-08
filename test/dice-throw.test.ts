import { describe, expect, it } from "vitest";

import type { DieKind } from "../client/src/dice-solids";
import type { Roll } from "../src/dice-notation";

import { dot, multiply, normalize, rotate, sub } from "../client/src/dice-math";
import {
  BASE_TRAY,
  flickReach,
  FRAME_STRIDE,
  hashThrow,
  simulate,
  type Tray,
  trayOf,
} from "../client/src/dice-physics";
import { eyeOf, trayRect } from "../client/src/dice-renderer";
import { solid } from "../client/src/dice-solids";
import {
  bodiesOf,
  cameraFacingOf,
  finalRotation,
  numbering,
  throwDice,
} from "../client/src/dice-throw";
import { DiceWorld, frameAt } from "../client/src/dice-world";

// What can go wrong with the shared throw, and what guards it here:
// - a die ends tilted, on an edge or leaning on another: "lies flat"
// - a d100, a ball with no face to lie on, never stops or leaves the tray:
//   "comes to rest", and "stays in the tray, apart" with its full radius
// - a crowd of balls has no room on the floor, so one ends on top of others
//   and is cut into them at the cap: "a crowd of balls"
// - the top face is not the server's value: "shows the server's value"
// - a die leaves the tray or ends inside another: "stays in the tray, apart"
// - a throw that never settles is cut differently on two screens: "the cap"
// - the numeral rotates to face the screen: "keeps engraved numerals"
// - the simulation changes by accident: the fixed-seed tripwire
// - a transcendental function creeps back in: test/dice-exact.test.ts
// - engines disagree: e2e/tests/dice-determinism.spec.ts runs the same
//   seeds in Chromium, Firefox and WebKit against these hashes.

const SIDES = [4, 6, 8, 10, 12, 20, 100];
const KINDS: DieKind[] = ["d4", "d6", "d8", "d10", "d12", "d20", "d100"];

function pool(seed: number): number[] {
  return Array.from(
    { length: 1 + (seed % 20) },
    (_, k) => SIDES[(seed * 7 + k * 3) % SIDES.length]!,
  );
}

const CROWDS: DieKind[][] = [
  Array.from({ length: 20 }, (): DieKind => "d100"),
  Array.from({ length: 20 }, (_, i): DieKind => (i % 4 === 3 ? "d20" : "d100")),
  Array.from({ length: 20 }, (_, i): DieKind => (i % 2 === 0 ? "d100" : "d12")),
];

const SEEDS = Array.from({ length: 40 }, (_, i) => Math.imul(i + 1, 2_654_435_761) >>> 0);

function lastPosition(frames: Float64Array): [number, number, number] {
  const at = frames.length - FRAME_STRIDE;
  return [frames[at]!, frames[at + 1]!, frames[at + 2]!];
}

describe("the shared throw", () => {
  it.each(SEEDS)(
    "with seed %i leaves every die lying flat on a face, a ball on the floor",
    (seed) => {
      const kinds = bodiesOf(pool(seed).map((sides) => ({ sides, value: 1 }))).map(
        (body) => body.kind,
      );
      const thrown = simulate(kinds, seed);
      kinds.forEach((kind, i) => {
        const rotation = finalRotation(thrown, i);
        const shape = solid(kind);
        const lowest = Math.min(...shape.faces.map((face) => rotate(rotation, face.normal)[1]));
        expect(lowest).toBeLessThan(shape.ball ? -0.97 : -0.9994);
        expect(lastPosition(thrown.frames[i]!)[1]).toBeCloseTo(shape.inradius, 9);
      });
    },
  );

  it.each(SEEDS)("with seed %i stays in the tray, every die apart", (seed) => {
    const kinds = bodiesOf(pool(seed).map((sides) => ({ sides, value: 1 }))).map(
      (body) => body.kind,
    );
    const thrown = simulate(kinds, seed);
    const ends = thrown.frames.map(lastPosition);
    ends.forEach(([x, , z], i) => {
      // A ball is all inside the walls; the others' corners may lean over.
      const reach = solid(kinds[i]!).ball ? solid(kinds[i]!).inradius - 0.01 : 0;
      expect(Math.abs(x)).toBeLessThan(BASE_TRAY.width / 2 - reach);
      expect(Math.abs(z)).toBeLessThan(BASE_TRAY.depth / 2 - reach);
    });
    ends.forEach((a, i) =>
      ends.slice(i + 1).forEach((b, k) => {
        const gap = Math.hypot(a[0] - b[0], a[2] - b[2]);
        const touch = (solid(kinds[i]!).inradius + solid(kinds[i + 1 + k]!).inradius) * 0.9;
        expect(gap).toBeGreaterThan(touch);
      }),
    );
  });

  it.each(SEEDS.slice(0, 20))("with seed %i a d100 among other dice comes to rest", (seed) => {
    const thrown = simulate(["d100", "d6", "d100", "d20", "d8"], seed);
    expect(thrown.settledAt).toBeLessThan(3.2);
    // Still across the floor and in its turning over the last two frames.
    for (const frames of [thrown.frames[0]!, thrown.frames[2]!]) {
      const last = [...frames.slice(-FRAME_STRIDE)];
      const before = [...frames.slice(-2 * FRAME_STRIDE, -FRAME_STRIDE)];
      for (const at of [0, 2, 3, 4, 5, 6]) expect(before[at]).toBeCloseTo(last[at]!, 9);
    }
  });

  it("throws balls at their full size until they crowd the tray", () => {
    const sizes = (kinds: DieKind[]) => simulate(kinds, 3).sizes;
    expect(sizes(["d100", "d20"])).toEqual([1, 1]);
    expect(sizes(Array.from({ length: 13 }, () => "d100"))).toEqual(Array(13).fill(1));
    expect(sizes(Array.from({ length: 20 }, () => "d100"))[0]).toBeCloseTo(1 / 1.2, 12);
    const mixed = sizes([...CROWDS[2]!]);
    expect(mixed[0]).toBeGreaterThan(1 / 1.2);
    expect(mixed[0]).toBeLessThan(1);
    expect(mixed[1]).toBe(1);
  });

  it.each(SEEDS.slice(0, 12))(
    "with seed %i a crowd of balls comes to rest by itself, apart, on the floor",
    (seed) => {
      expect(simulate(CROWDS[0]!, seed).settledAt).toBeLessThan(4.2);
      for (const kinds of CROWDS) {
        const thrown = simulate(kinds, seed);
        const ends = thrown.frames.map(lastPosition);
        const reach = kinds.map((kind, i) => solid(kind).inradius * thrown.sizes[i]!);
        ends.forEach(([x, y, z], i) => {
          expect(y).toBeCloseTo(reach[i]!, 9);
          expect(Math.abs(x)).toBeLessThan(BASE_TRAY.width / 2 - reach[i]! + 0.01);
          expect(Math.abs(z)).toBeLessThan(BASE_TRAY.depth / 2 - reach[i]! + 0.01);
          ends.slice(i + 1).forEach((other, k) => {
            const touch = (reach[i]! + reach[i + 1 + k]!) * 0.98;
            expect(Math.hypot(x - other[0], z - other[2])).toBeGreaterThan(touch);
          });
        });
      }
    },
  );

  it.each(KINDS)("puts every value of a %s on top", (kind) => {
    const shape = solid(kind);
    const values = [...new Set(shape.features.map((feature) => feature.value))];
    const thrown = simulate([kind], 7);
    const rotation = finalRotation(thrown, 0);
    for (const value of values) {
      const shown = multiply(rotation, numbering(kind, rotation, value));
      const top = shape.features.reduce((a, b) =>
        rotate(shown, b.dir)[1] > rotate(shown, a.dir)[1] ? b : a,
      );
      expect(top.value).toBe(value);
      expect(rotate(shown, top.dir)[1]).toBeGreaterThan(0.999);
    }
  });

  it.each(KINDS.slice(1))("keeps engraved numerals at their landing angle on a %s", (kind) => {
    const shape = solid(kind);
    const target = shape.features.find(({ value }) => value === 1)!;
    const angles = [];
    for (const seed of SEEDS.slice(0, 10)) {
      const rotation = finalRotation(simulate([kind], seed), 0);
      const turn = numbering(kind, rotation, target.value);
      angles.push(rotate(multiply(rotation, turn), target.up!)[2]);
    }
    expect(angles.some((angle) => angle > 0)).toBe(true);
  });

  it("centres an off-axis d100's rolled face in the camera", () => {
    const value = 63;
    const run = throwDice([{ sides: 100, value }], 6);
    run.advance(Infinity);
    const planned = run.planned();
    const spun = multiply(finalRotation(planned.thrown, 0), planned.numbering[0]!);
    const eye = eyeOf(BASE_TRAY);
    const shown = multiply(cameraFacingOf(planned, eye)[0]!, spun);
    const direction = normalize(sub(eye, lastPosition(planned.thrown.frames[0]!)));
    const face = solid("d100").features.find((feature) => feature.value === value)!;
    expect(dot(rotate(shown, face.dir), direction)).toBeCloseTo(1, 9);
  });

  it.each([
    ["the base", BASE_TRAY],
    ["a wide", trayOf(2.5)],
  ] as [string, Tray][])(
    "starts a flick in %s tray at the release point and moves in the flick's direction",
    (_, tray) => {
      const launch = { vx: 0.5, vz: -0.25, x: 0.4, z: -0.35 };
      const run = throwDice([{ sides: 6, value: 4 }], 7, { launch, tray });
      run.advance(Number.POSITIVE_INFINITY);
      const { numbering: turns, thrown } = run.planned();
      const frames = thrown.frames[0]!;
      const reach = flickReach(tray);
      expect(frames[0]).toBeCloseTo(launch.x * reach.x, 9);
      expect(frames[2]).toBeCloseTo(launch.z * reach.z, 9);
      expect(frames[FRAME_STRIDE]).toBeGreaterThan(frames[0]!);
      expect(frames[FRAME_STRIDE + 2]).toBeLessThan(frames[2]!);
      const landed = multiply(finalRotation(thrown, 0), turns[0]!);
      const target = solid("d6").features.find(({ value }) => value === 4)!;
      expect(rotate(landed, target.dir)[1]).toBeCloseTo(1, 9);
    },
  );

  it.each([
    [1440, 760],
    [390, 640],
    [1024, 1100],
  ])("fills a %i×%i dice area with the tray at the base tray's scale", (width, height) => {
    const filled = trayRect(width, height, trayOf(width / height));
    expect(filled.width).toBeCloseTo(width, 6);
    expect(filled.height).toBeCloseTo(height, 6);
    expect(filled.pxPerUnit).toBeCloseTo(trayRect(width, height, BASE_TRAY).pxPerUnit, 6);
  });

  it.each([
    ["wide", trayOf(2.5)],
    ["tall", trayOf(0.4)],
  ] as [string, Tray][])("keeps every die in a %s tray, apart and lying flat", (_, tray) => {
    for (const seed of SEEDS.slice(0, 12)) {
      const kinds = bodiesOf(pool(seed).map((sides) => ({ sides, value: 1 }))).map(
        (body) => body.kind,
      );
      const thrown = simulate(kinds, seed, tray);
      const ends = thrown.frames.map(lastPosition);
      ends.forEach(([x, , z], i) => {
        const shape = solid(kinds[i]!);
        const reach = shape.ball ? shape.inradius * thrown.sizes[i]! - 0.01 : 0;
        expect(Math.abs(x)).toBeLessThan(tray.width / 2 - reach);
        expect(Math.abs(z)).toBeLessThan(tray.depth / 2 - reach);
        const lowest = Math.min(
          ...shape.faces.map((face) => rotate(finalRotation(thrown, i), face.normal)[1]),
        );
        expect(lowest).toBeLessThan(shape.ball ? -0.97 : -0.9994);
        ends.slice(i + 1).forEach((other, k) => {
          const touch =
            (shape.inradius * thrown.sizes[i]! +
              solid(kinds[i + 1 + k]!).inradius * thrown.sizes[i + 1 + k]!) *
            0.9;
          expect(Math.hypot(x - other[0], z - other[2])).toBeGreaterThan(touch);
        });
      });
    }
  });

  // The dice start in the bottom right corner, so a throw that is too weak for
  // the tray leaves the far halves nearly empty.
  it.each([
    ["the left half of a wide", trayOf(2.5), 0],
    ["the top half of a tall", trayOf(0.4), 2],
  ] as [string, Tray, 0 | 2][])("spreads dice into %s tray", (_, tray, axis) => {
    const ends = SEEDS.slice(0, 20).flatMap((seed) =>
      simulate(KINDS, seed, tray).frames.map((frames) => lastPosition(frames)[axis]),
    );
    expect(ends.filter((end) => end < 0).length).toBeGreaterThan(ends.length / 4);
  });

  it("reads a d4 at the corner that points up", () => {
    const shape = solid("d4");
    const rotation = finalRotation(simulate(["d4"], 11), 0);
    for (const value of [1, 2, 3, 4]) {
      const shown = multiply(rotation, numbering("d4", rotation, value));
      const heights = shape.verts.map((corner) => rotate(shown, corner)[1]);
      expect(heights.indexOf(Math.max(...heights))).toBe(value - 1);
    }
  });

  it("shows a d100's value straight up wherever the ball stopped", () => {
    for (const value of [1, 10, 63, 90, 100]) {
      const run = throwDice([{ sides: 100, value }], 5);
      run.advance(Number.POSITIVE_INFINITY);
      const { bodies, numbering: turns, thrown } = run.planned();
      expect(bodies).toEqual([{ kind: "d100", value }]);
      const shown = multiply(finalRotation(thrown, 0), turns[0]!);
      const face = solid("d100").features.find((feature) => feature.value === value)!;
      expect(rotate(shown, face.dir)[1]).toBeCloseTo(1, 9);
    }
  });

  it("gives the d100 a hundred faces, each its own number", () => {
    const { faces, features } = solid("d100");
    expect(faces).toHaveLength(100);
    expect(new Set(features.map((feature) => feature.value))).toEqual(
      new Set(Array.from({ length: 100 }, (_, i) => i + 1)),
    );
  });

  // Seed and pool found by search: a throw that is still moving at the cap.
  it("cuts a throw that will not settle at the cap, the same way every time", () => {
    const kinds = bodiesOf(
      [20, 8, 20, 8, 20, 8, 20, 8, 20, 8, 20, 8, 20, 8, 20, 8, 20, 8].map((sides) => ({
        sides,
        value: 1,
      })),
    ).map((body) => body.kind);
    const thrown = simulate(kinds, 1_057_067_124);
    expect(thrown.snapped).toBeGreaterThan(0);
    expect(thrown.settledAt).toBe(3.2);
    // 3.2 s at 60 frames a second, the first frame, and the 12 eased ones.
    expect(thrown.frames[0]!.length / FRAME_STRIDE).toBe(192 + 1 + 12);
    kinds.forEach((kind, i) => {
      const rotation = finalRotation(thrown, i);
      const lowest = Math.min(...solid(kind).faces.map((face) => rotate(rotation, face.normal)[1]));
      expect(lowest).toBeLessThan(-0.999_999);
    });
    expect(hashThrow(simulate(kinds, 1_057_067_124))).toBe(hashThrow(thrown));
  });

  it("throws a d100 as one die", () => {
    expect(bodiesOf([{ sides: 100, value: 63 }])).toEqual([{ kind: "d100", value: 63 }]);
  });

  it("makes the same frames however the work is split", () => {
    const dice = pool(19).map((sides) => ({ sides, value: 1 }));
    const whole = throwDice(dice, 1234);
    whole.advance(Number.POSITIVE_INFINITY);
    const sliced = throwDice(dice, 1234);
    let slices = 0;
    while (!sliced.advance(0)) slices += 1;
    expect(slices).toBeGreaterThan(10);
    expect(hashThrow(sliced.planned().thrown)).toBe(hashThrow(whole.planned().thrown));
  });

  // NOTE: a tripwire, not a specification. These hashes change whenever the
  // simulation, the solids or the throw's start change. Update them only in
  // a commit that changes those on purpose, after the cross-engine e2e
  // (e2e/tests/dice-determinism.spec.ts) agrees on the new values; every
  // client of a board must run the same simulation.
  it("throws as it always has", () => {
    expect(hashThrow(simulate(KINDS, 7))).toBe("0d2cc80e");
    expect(hashThrow(simulate(["d100"], 2_026))).toBe("76bc62aa");
    expect(hashThrow(simulate(KINDS.slice(0, 6), 7))).toBe("2e06c497");
    expect(hashThrow(simulate(["d20"], 2_026))).toBe("e4fe3cb2");
    // Crowded throws use smaller balls.
    expect(CROWDS.map((kinds) => hashThrow(simulate(kinds, 7)))).toEqual([
      "6d78f8a6",
      "239f70ee",
      "7ebfc92c",
    ]);
  });
});

describe("a running tray", () => {
  const first: Roll = {
    id: 10,
    at: 1_000,
    name: "Ada",
    sub: "ada",
    seed: 17,
    dice: [{ sides: 6, value: 6 }],
  };
  const second: Roll = {
    ...first,
    id: 11,
    at: 1050,
    seed: 83,
    launch: { x: -0.8, z: -0.8, vx: 0, vz: 0 },
  };
  it("adds a distant roll without changing a moving body's trajectory or losing its drop state", () => {
    const control = new DiceWorld(),
      shared = new DiceWorld();
    const roll = { ...first, outcome: { total: 0, kept: [false] } };
    for (const world of [control, shared]) world.add(roll);
    control.advance(frameAt(second.at));
    const original = shared.dice[0];
    shared.add(second);
    expect(shared.dice[0]).toBe(original);
    for (let frame = frameAt(second.at); frame < frameAt(6000); frame++) {
      shared.advance(frame);
      control.advance(frame);
      expect(shared.dice[0]).toEqual(control.dice[0]);
    }
    expect(shared.dice[0]).toMatchObject({
      kept: false,
      asleep: true,
      settled: expect.any(Number),
    });
  });
  it("wakes a resting die on contact and reuses the picked body on a reroll", () => {
    const world = new DiceWorld();
    world.add(first);
    world.advance(frameAt(6000));
    const die = world.dice[0]!,
      [x, , z] = die.position,
      reach = flickReach(BASE_TRAY);
    world.add({
      ...second,
      at: 6000,
      launch: { x: x / reach.x - 0.18, z: z / reach.z, vx: 1, vz: 0 },
    });
    world.advance(frameAt(10000));
    expect(die.position[0] - x).toBeGreaterThan(0.5);
    world.add({ ...second, id: 12, at: 10000, rerollOf: die.source });
    expect(world.dice).toHaveLength(2);
    expect(world.dice[1]).toBe(die);
  });
  it("recovers a moving tray from its checkpoint with identical collisions and expiry", () => {
    const live = new DiceWorld();
    live.add(first);
    live.advance(frameAt(1040));
    const observer = new DiceWorld();
    observer.restore(structuredClone(live.snapshot()));
    for (const world of [live, observer]) {
      world.add(second);
      world.advance(frameAt(7000));
    }
    expect(observer.snapshot()).toEqual(live.snapshot());
    observer.advance(frameAt(62000));
    expect(observer.dice).toHaveLength(0);
  });
});
