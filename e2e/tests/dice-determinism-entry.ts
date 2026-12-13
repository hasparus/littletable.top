import { landedFeature } from "../../client/src/dice-solids";
import { DiceWorld } from "../../client/src/dice-world";

export function hash(sides: number[], seed: number, aspect?: number) {
  const world = new DiceWorld();
  const dice = sides.map((sides) => ({ sides }));
  world.add({ id: 1, at: 100, aspect, name: "", sub: "", seed, phase: "rolling", dice });
  world.add({
    id: 2,
    at: 150,
    aspect,
    name: "",
    sub: "",
    seed: seed + 1,
    phase: "rolling",
    dice: [{ sides: 6 }],
  });
  world.advance(750);
  const state = () =>
    world.dice.map((die) => [
      die.position,
      die.rotation,
      landedFeature(die.solid, die.rotation).value,
      die.asleep,
    ]);
  const first = state();
  const picked = world.dice[0]!;
  world.add({
    id: 3,
    at: 13_000,
    name: "",
    sub: "",
    phase: "rolling",
    dice: [{ sides: sides[0]! }],
    seed: picked.flickSeed!,
    rerollOf: picked.source,
    launch: { x: -0.32, z: 0.45, vx: 0.8, vz: -0.7 },
  });
  world.advance(1500);
  return JSON.stringify([first, state()]);
}
