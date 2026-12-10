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
  return JSON.stringify(
    world.dice.map((die) => [
      die.position,
      die.rotation,
      landedFeature(die.solid, die.rotation).value,
      die.asleep,
    ]),
  );
}
