import { describe, expect, it } from "vitest";

import type { Roll } from "../src/dice-notation";

import { rotate } from "../client/src/dice-math";
import {
  BASE_TRAY,
  createBodies,
  flickReach,
  step,
  trayOf,
  wallsOf,
} from "../client/src/dice-physics";
import { trayRect } from "../client/src/dice-renderer";
import { landedFeature, solid } from "../client/src/dice-solids";
import { DiceWorld, frameAt } from "../client/src/dice-world";
import { advancePhysicsFrame } from "../client/src/table-physics";
import { DIE_SIDES } from "../src/limits";

const seeds = Array.from({ length: 40 }, (_, i) => Math.imul(i + 1, 2654435761) >>> 0);
function throwPool(sides: readonly number[], seed: number, aspect?: number) {
  const world = new DiceWorld();
  world.add({
    id: 1,
    at: 0,
    seed,
    sub: "",
    name: "",
    phase: "rolling",
    aspect,
    dice: sides.map((sides) => ({ sides })),
  });
  return world;
}

describe("the shared throw", () => {
  it.each(seeds)("settles above the floor, within the walls and apart for seed %i", (seed) => {
    const sides = Array.from(
      { length: 1 + (seed % 20) },
      (_, i) => DIE_SIDES[(seed + i * 3) % DIE_SIDES.length]!,
    );
    for (const aspect of [undefined, 0.4, 2.5]) {
      const world = throwPool(sides, seed, aspect);
      const tray = trayOf(aspect);
      world.advance(900);
      for (const [i, die] of world.dice.entries()) {
        const [x, y, z] = die.position;
        expect(die.asleep).toBe(true);
        const bottom = die.ball
          ? y - die.sphere
          : y + Math.min(...die.solid.core.map((p) => rotate(die.rotation, p)[1])) - die.solid.r;
        expect(bottom).toBeGreaterThan(-0.02);
        const reach = die.ball ? die.sphere : 0;
        expect(Math.abs(x) + reach).toBeLessThan(tray.width / 2 + 0.02);
        expect(Math.abs(z) + reach).toBeLessThan(tray.depth / 2 + 0.02);
        for (const other of world.dice.slice(i + 1)) {
          const distance = Math.hypot(
            x - other.position[0],
            y - other.position[1],
            z - other.position[2],
          );
          expect(distance).toBeGreaterThan(die.sphere + other.sphere - 0.05);
        }
      }
    }
  });

  it.each(seeds.slice(0, 12))("brings crowded percentile dice to rest for seed %i", (seed) => {
    for (const other of [100, 20, 12]) {
      const world = throwPool(
        Array.from({ length: 20 }, (_, i) => (i % 4 === 0 ? other : 100)),
        seed,
      );
      world.advance(900);
      for (const die of world.dice) {
        expect(die.asleep).toBe(true);
        expect(die.velocity).toEqual([0, 0, 0]);
        expect(die.angular).toEqual([0, 0, 0]);
      }
    }
  });

  it("uses a single full-size d100 until the pool crowds the tray", () => {
    expect(throwPool([100], 1).dice.map((d) => d.size)).toEqual([1]);
    expect(throwPool(Array(13).fill(100), 1).dice.map((d) => d.size)).toEqual(Array(13).fill(1));
    expect(throwPool(Array(20).fill(100), 1).dice[0]!.size).toBeCloseTo(1 / 1.2, 12);
    expect(new Set(solid("d100").features.map((f) => f.value))).toEqual(
      new Set(Array.from({ length: 100 }, (_, i) => i + 1)),
    );
  });

  it.each(DIE_SIDES)("reads the physical uppermost marking of the d%i", (n) => {
    const world = throwPool([n], 17);
    world.advance(600);
    const die = world.dice[0]!;
    const top = landedFeature(die.solid, die.rotation);
    for (const mark of die.solid.features)
      expect(rotate(die.rotation, top.dir)[1]).toBeGreaterThanOrEqual(
        rotate(die.rotation, mark.dir)[1],
      );
    if (n === 4) {
      const heights = die.solid.verts.map((p) => rotate(die.rotation, p)[1]);
      expect(top.value).toBe(heights.indexOf(Math.max(...heights)) + 1);
    }
  });

  it("flips a coin through the air and lays it flat on either face", () => {
    const landed = seeds.map((seed) => {
      const world = throwPool([2], seed);
      const die = world.dice[0]!;
      const start = die.position[1];
      let peak = start;
      let turns = 0;
      let up = landedFeature(die.solid, die.rotation).value;
      while (!die.asleep && world.frame < 600) {
        world.advance(world.frame + 1);
        peak = Math.max(peak, die.position[1]);
        const now = landedFeature(die.solid, die.rotation).value;
        if (now !== up) turns += 1;
        up = now;
      }
      expect(die.asleep).toBe(true);
      expect(peak).toBeGreaterThan(start + 2 * die.solid.radius);
      expect(turns).toBeGreaterThan(1);
      const { dir, value } = landedFeature(die.solid, die.rotation);
      expect(rotate(die.rotation, dir)[1]).toBeGreaterThan(0.999);
      return value;
    });
    expect(new Set(landed)).toEqual(new Set([1, 2]));
  });

  it.each([
    { hit: "metal", sides: 2, unheard: "plastic" },
    { hit: "plastic", sides: 6, unheard: "metal" },
  ] as const)("reports a d$sides landing as $hit", ({ hit, sides, unheard }) => {
    const world = new DiceWorld();
    world.add({ id: 1, at: 0, seed: 7, sub: "", name: "", phase: "rolling", dice: [{ sides }] });
    const impact = world.advance(600);
    expect(impact[hit]).toBeGreaterThan(1);
    expect(impact[unheard]).toBe(0);
  });

  it("tips over a coin that stands still on its rim", () => {
    const world = throwPool([2], 1);
    const die = world.dice[0]!;
    die.rotation = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    die.position = [0, 1, 0];
    die.velocity = [0, 0, 0];
    die.angular = [0, 0, 0];
    world.advance(600);
    const { dir } = landedFeature(die.solid, die.rotation);
    expect(die.asleep).toBe(true);
    expect(rotate(die.rotation, dir)[1]).toBeGreaterThan(0.999);
  });

  it.each([undefined, 2.5])(
    "starts a flick at the release point and follows its velocity on aspect %s",
    (aspect) => {
      const world = new DiceWorld();
      const launch = { x: 0.4, z: -0.35, vx: 0.5, vz: -0.25 };
      world.add({
        id: 1,
        at: 0,
        seed: 7,
        sub: "",
        name: "",
        phase: "rolling",
        aspect,
        launch,
        dice: [{ sides: 6 }],
      });
      const die = world.dice[0]!;
      const [x, , z] = die.position;
      const reach = flickReach(trayOf(aspect));
      expect(x).toBeCloseTo(launch.x * reach.x, 9);
      expect(z).toBeCloseTo(launch.z * reach.z, 9);
      world.advance(1);
      expect(die.position[0]).toBeGreaterThan(x);
      expect(die.position[2]).toBeLessThan(z);
    },
  );

  it.each([
    [2.5, 0],
    [0.4, 2],
  ] as const)("reaches the far half of a tray with aspect %s", (aspect, axis) => {
    const ends = seeds.slice(0, 20).flatMap((seed) => {
      const world = throwPool(DIE_SIDES, seed, aspect);
      world.advance(600);
      return world.dice.map((d) => d.position[axis]);
    });
    expect(ends.filter((x) => x < 0).length).toBeGreaterThan(ends.length / 4);
  });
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
  it("keeps the physical orientation through the last frame of seed 17", () => {
    const world = new DiceWorld();
    world.add({ ...first, outcome: undefined, phase: "rolling", dice: [{ sides: 6 }] });
    const bodies = createBodies(["d6"], 17, BASE_TRAY);
    const walls = wallsOf(BASE_TRAY);
    for (let frame = 0; frame < 240 && !bodies[0]!.asleep; frame++) {
      advancePhysicsFrame(() => {
        step(bodies, walls);
      });
      world.advance(world.frame + 1);
      expect(world.dice[0]!.rotation).toEqual(bodies[0]!.rotation);
    }
    const die = world.dice[0]!;
    expect(die.asleep).toBe(true);
    expect(landedFeature(die.solid, die.rotation).value).toBe(1);
  });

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
  it("keeps a local flick and its collisions when the room confirms it later", () => {
    const local = new DiceWorld();
    local.add(first);
    local.add(second);
    local.advance(frameAt(6000));
    const before = local.snapshot();
    const [target, picked] = local.dice;
    const [x, , z] = target!.position;
    const reach = flickReach(BASE_TRAY);
    const flick = {
      phase: "rolling" as const,
      name: first.name,
      sub: first.sub,
      dice: [{ sides: 6 }],
      released: 0,
      id: -1,
      seq: local.id,
      at: 6000,
      seed: picked!.flickSeed!,
      rerollOf: picked!.source,
      launch: { x: x / reach.x - 0.18, z: z / reach.z, vx: 1, vz: 0 },
    };
    local.add(flick);
    local.advance(frameAt(6200));
    expect(target!.position[0]).toBeGreaterThan(x);
    const rotation = picked!.rotation;
    const receipt = { ...flick, id: 12, seq: 12, at: 6250 };
    expect(local.confirmFlick(before, flick, { ...receipt, seed: flick.seed + 1 })).toBe(false);
    expect(local.confirmFlick(before, flick, receipt)).toBe(true);
    expect(local.dice[1]).toBe(picked);
    expect(picked!.rotation).toBe(rotation);
    const remote = new DiceWorld();
    remote.restore(before);
    remote.add(receipt);
    remote.advance(local.frame);
    expect(local.snapshot()).toEqual(remote.snapshot());
    for (const world of [local, remote]) world.advance(frameAt(12000));
    expect(local.snapshot()).toEqual(remote.snapshot());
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
