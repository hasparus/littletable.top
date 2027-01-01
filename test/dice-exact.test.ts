import { afterEach, expect, it, vi } from "vitest";

// Only these are exact in every JavaScript engine, so only these may run
// between a seed and the last frame of a throw (see client/src/dice-math.ts).
const EXACT = new Set(["abs", "floor", "imul", "max", "min", "sqrt"]);

afterEach(() => {
  vi.restoreAllMocks();
});

it("throws without any Math function that engines may round differently", async () => {
  const inexact = Object.getOwnPropertyNames(Math).filter(
    (name) => typeof Reflect.get(Math, name) === "function" && !EXACT.has(name),
  );
  expect(inexact).toEqual(expect.arrayContaining(["sin", "cos", "tan", "atan2", "pow", "exp"]));
  expect(inexact).toEqual(expect.arrayContaining(["log", "hypot", "cbrt", "random"]));
  for (const name of inexact) {
    vi.spyOn(Math, name as "sin").mockImplementation(() => {
      throw new Error(`Math.${name} on the simulation path`);
    });
  }
  // NOTE: imported fresh and under the stubs, so the solids' constants and
  // caches are built here too.
  vi.resetModules();
  const { DiceWorld } = await import("../client/src/dice-world");
  const { landedFeature } = await import("../client/src/dice-solids");
  const world = new DiceWorld();
  world.add({
    id: 1,
    at: 0,
    aspect: 1.87,
    name: "",
    sub: "",
    seed: 7,
    phase: "rolling",
    dice: [2, 4, 6, 8, 10, 12, 20, 100].map((sides) => ({ sides })),
  });
  world.advance(600);
  for (const die of world.dice) {
    expect(die.asleep).toBe(true);
    expect(landedFeature(die.solid, die.rotation).value).toBeGreaterThan(0);
  }
});
