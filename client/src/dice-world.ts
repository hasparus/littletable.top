import { canAnimate, rollResult, type TrayEvent, type RollSource } from "../../src/dice-notation";
import { DIE_SIDES, LIVE_DICE_MS, MAX_DICE } from "../../src/limits";
import { dot } from "./dice-math";
import { createBodies, step, trayOf, wallsOf, type Body } from "./dice-physics";
import { solid, type DieKind } from "./dice-solids";
import { advancePhysicsFrame, FPS } from "./table-physics";

const kindBySides = new Map<number, DieKind>(DIE_SIDES.map((sides) => [sides, `d${sides}`]));
export const frameAt = (ms: number) => Math.floor((ms * FPS) / 1000);
type Die = Body & {
  source: RollSource;
  born: number;
  rethrown: boolean;
  color?: string;
  kept: boolean;
  settled?: number;
  slowFrames: number;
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
  roll: TrayEvent,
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

export function diceOnTray(journal: { base: TraySnapshot; events: TrayEvent[] }, at: number) {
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
  return dice.filter((die) => die.born > cutoff);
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
        const slow = dot(die.velocity, die.velocity) < 1 && dot(die.angular, die.angular) < 0.25;
        die.slowFrames = die.asleep ? FPS / 2 : slow ? (die.slowFrames ?? 0) + 1 : 0;
        if (die.slowFrames >= FPS / 2) {
          die.slowFrames = FPS / 2;
          die.asleep = true;
          die.angular = [0, 0, 0];
          die.velocity = [0, 0, 0];
        }
        if (die.asleep && die.settled === undefined) {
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
  add(roll: TrayEvent) {
    this.advance(frameAt(roll.at));
    this.id = roll.id;
    applyRoll(this.dice, roll, (picked) => {
      if (this.dice.length === 0 && picked === undefined) {
        this.aspect = roll.aspect;
        this.walls = wallsOf(trayOf(this.aspect));
      }
      const bodies = createBodies(
        roll.dice.map((die) => kindBySides.get(die.sides)!),
        roll.seed ?? roll.id,
        trayOf(this.aspect),
        roll.launch,
        picked?.size,
      );
      const kept = roll.phase === "rolling" ? undefined : rollResult(roll).kept;
      return bodies.map((body, index) =>
        Object.assign(picked ?? body, {
          ...body,
          rotation: picked?.rotation ?? body.rotation,
          source: { id: roll.id, index },
          rethrown: picked !== undefined,
          settled: undefined,
          born: this.frame,
          slowFrames: 0,
          color: roll.color,
          kept: kept?.[index] !== false,
        }),
      );
    });
  }
}
