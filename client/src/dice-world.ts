import type { Quat } from "./dice-math";

import { canAnimate, rollResult, type Roll, type RollSource } from "../../src/dice-notation";
import { LIVE_DICE_MS, MAX_DICE } from "../../src/limits";
import { createBodies, flatPose, step, trayOf, wallsOf, type Body } from "./dice-physics";
import { solid, type DieKind } from "./dice-solids";
import { bodiesOf, numbering } from "./dice-throw";
import { advancePhysicsFrame, FPS } from "./table-physics";

export const frameAt = (ms: number) => Math.floor((ms * FPS) / 1000);
type Die = Body & {
  source: RollSource;
  born: number;
  rethrown: boolean;
  color?: string;
  value: number;
  kept: boolean;
  numbered?: Quat;
  settled?: number;
  awakeFrames: number;
};
export type TraySnapshot = {
  id: number;
  frame: number;
  aspect?: number;
  dice: (Omit<Die, "solid"> & { kind: DieKind })[];
};

const sameDie = (a: RollSource, b: RollSource) => a.id === b.id && a.index === b.index;

function applyRoll<T extends { source: RollSource }>(
  dice: T[],
  roll: Roll,
  make: (picked?: T) => T[],
) {
  if (!canAnimate(roll)) return;
  let picked: T | undefined;
  if (roll.rerollOf) {
    const source = roll.rerollOf;
    const index = dice.findIndex((die) => sameDie(die.source, source));
    if (index === -1) return;
    [picked] = dice.splice(index, 1);
  }
  const added = make(picked);
  dice.splice(0, Math.max(0, dice.length + added.length - MAX_DICE * 3));
  dice.push(...added);
}

export function dieOnTray(
  journal: { base: TraySnapshot; events: Roll[] },
  source: RollSource,
  at: number,
) {
  const cutoff = frameAt(at) - frameAt(LIVE_DICE_MS);
  const dice = journal.base.dice.map((d) => ({
    source: d.source,
    born: d.born,
    sides: Number(d.kind.slice(1)),
    color: d.color,
  }));
  for (const roll of journal.events) {
    applyRoll(dice, roll, () =>
      roll.dice.map((die, index) => ({
        source: { id: roll.id, index },
        born: frameAt(roll.at),
        sides: die.sides,
        color: roll.color,
      })),
    );
  }
  return dice.find((die) => die.born > cutoff && sameDie(die.source, source));
}

export class DiceWorld {
  id = 0;
  frame = 0;
  aspect?: number;
  dice: Die[] = [];
  private walls = wallsOf(trayOf());
  snapshot() {
    return {
      id: this.id,
      frame: this.frame,
      aspect: this.aspect,
      dice: this.dice.map(({ solid, ...die }) => ({ ...die, kind: solid.kind })),
    } satisfies TraySnapshot;
  }
  restore(state: TraySnapshot) {
    this.frame = state.frame;
    this.id = state.id;
    this.aspect = state.aspect;
    this.walls = wallsOf(trayOf(this.aspect));
    this.dice = state.dice.map(({ kind, ...die }) => ({ ...die, solid: solid(kind) }));
  }
  advance(to: number) {
    const newest = this.dice.at(-1);
    if (newest && to - newest.born >= frameAt(LIVE_DICE_MS)) this.dice = [];
    let impact = 0;
    while (this.frame < to && this.dice.some((die) => !die.asleep)) {
      ++this.frame;
      this.expire();
      advancePhysicsFrame(() => {
        impact = Math.max(impact, step(this.dice, this.walls));
      });
      for (const die of this.dice) {
        die.awakeFrames = die.asleep ? 0 : die.awakeFrames + 1;
        if (!die.asleep && die.awakeFrames < FPS * 4) continue;
        if (!die.asleep || !die.numbered) {
          const rest = flatPose(die);
          die.rotation = rest.rotation;
          die.position = rest.position;
          die.asleep = true;
          die.angular = [0, 0, 0];
          die.velocity = [0, 0, 0];
          die.awakeFrames = 0;
        }
        if (!die.numbered) {
          die.numbered = numbering(die.solid.kind, die.rotation, die.value);
          die.settled = this.frame;
        }
      }
    }
    this.frame = Math.max(this.frame, to);
    this.expire();
    return impact;
  }
  private expire() {
    if (this.dice.some((die) => this.frame - die.born >= frameAt(LIVE_DICE_MS)))
      this.dice = this.dice.filter((die) => this.frame - die.born < frameAt(LIVE_DICE_MS));
  }
  add(roll: Roll) {
    this.advance(frameAt(roll.at));
    this.id = roll.id;
    applyRoll(this.dice, roll, (picked) => {
      if (this.dice.length === 0 && picked === undefined) {
        this.aspect = roll.aspect;
        this.walls = wallsOf(trayOf(this.aspect));
      }
      const bodies = createBodies(
        bodiesOf(roll.dice).map((d) => d.kind),
        roll.seed ?? roll.id,
        trayOf(this.aspect),
        roll.launch,
        picked?.size,
      );
      const { kept } = rollResult(roll);
      return bodies.map((body, index) =>
        Object.assign(picked ?? body, {
          ...body,
          source: { id: roll.id, index },
          rethrown: picked !== undefined,
          numbered: undefined,
          settled: undefined,
          born: this.frame,
          awakeFrames: 0,
          color: roll.color,
          value: roll.dice[index]!.value,
          kept: kept[index] !== false,
        }),
      );
    });
  }
}
