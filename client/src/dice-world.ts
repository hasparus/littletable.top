import {
  canAnimate,
  rollResult,
  sequence,
  type DiceLaunch,
  type ThrowEvent,
  type TrayEvent,
  type RollSource,
} from "../../src/dice-notation";
import { DIE_SIDES, LIVE_DICE_MS, MAX_DICE } from "../../src/limits";
import { dot } from "./dice-math";
import {
  createBodies,
  silence,
  standsOnRim,
  step,
  trayOf,
  wallsOf,
  type Body,
} from "./dice-physics";
import { solid, type DieKind } from "./dice-solids";
import { advancePhysicsFrame, FPS } from "./table-physics";

const kindBySides = new Map<number, DieKind>(DIE_SIDES.map((sides) => [sides, `d${sides}`]));
export const frameAt = (ms: number) => Math.floor((ms * FPS) / 1000);
export type Flick = ThrowEvent & {
  launch: DiceLaunch;
  rerollOf: RollSource;
  released: number;
  refused?: boolean;
};
type Die = Body & {
  source: RollSource;
  flickSeed?: number;
  /** Picks the coin design. A coin keeps it when someone picks it up. */
  mint: number;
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

export const sameDie = (a: RollSource, b: RollSource) => a.id === b.id && a.index === b.index;

function applyRoll<T extends { source: RollSource }>(
  dice: T[],
  roll: TrayEvent,
  make: (picked?: T) => T[],
) {
  if (!canAnimate(roll)) return;
  if (roll.phase === "rolling" && roll.evict) {
    const { evict } = roll;
    const index = dice.findIndex((d) => sameDie(d.source, evict));
    if (index !== -1) dice.splice(index, 1);
  }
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

const thrownSides = (roll: TrayEvent) =>
  roll.phase !== "rolling" && roll.initial ? roll.initial : roll.dice.map((d) => d.sides);
const firstIndex = (roll: TrayEvent) => (roll.phase === "rolling" ? (roll.offset ?? 0) : 0);

function identity(roll: TrayEvent, index: number) {
  const offset = firstIndex(roll) + index;
  return {
    source: { id: roll.id, index: offset },
    flickSeed: Math.imul((roll.seed ?? roll.id) + offset + 1, 2_654_435_761) >>> 0,
    color: roll.color,
  };
}

export function diceOnTray(journal: { base: TraySnapshot; events: TrayEvent[] }, at: number) {
  const cutoff = frameAt(at) - frameAt(LIVE_DICE_MS);
  const dice = journal.base.dice.map((d) => ({
    source: d.source,
    flickSeed: d.flickSeed,
    born: d.born,
    sides: Number(d.kind.slice(1)),
    color: d.color,
  }));
  for (const roll of journal.events) {
    applyRoll(dice, roll, () =>
      thrownSides(roll).map((sides, index) => ({
        ...identity(roll, index),
        born: frameAt(roll.at),
        sides,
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
    const impact = silence();
    while (this.frame < to && this.dice.some((die) => !die.asleep)) {
      ++this.frame;
      this.expire();
      advancePhysicsFrame(() => {
        const { metal, plastic } = step(this.dice, this.walls);
        impact.metal = Math.max(impact.metal, metal);
        impact.plastic = Math.max(impact.plastic, plastic);
      });
      for (const die of this.dice) {
        const slow =
          !standsOnRim(die) &&
          dot(die.velocity, die.velocity) < 1 &&
          dot(die.angular, die.angular) < 0.25;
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
  // WARNING: Shifting the start time on a moving tray can change collisions. Replay it in room order.
  confirmFlick(before: TraySnapshot, flick: Flick, receipt: TrayEvent) {
    const die = this.dice.at(-1);
    const { launch } = receipt;
    if (
      !die ||
      die.source.id !== flick.id ||
      sequence(receipt) !== this.id + 1 ||
      frameAt(receipt.at) < before.frame ||
      !receipt.rerollOf ||
      !sameDie(receipt.rerollOf, flick.rerollOf) ||
      receipt.seed !== flick.seed ||
      !launch ||
      launch.x !== flick.launch.x ||
      launch.z !== flick.launch.z ||
      launch.vx !== flick.launch.vx ||
      launch.vz !== flick.launch.vz
    )
      return false;
    const shift = frameAt(receipt.at) - die.born;
    if (
      shift &&
      before.dice.some(
        (d) => !d.asleep || d.born + frameAt(LIVE_DICE_MS) <= this.frame + Math.max(0, shift),
      )
    )
      return false;
    this.frame += shift;
    this.id = sequence(receipt);
    die.source = { id: receipt.id, index: 0 };
    die.born += shift;
    if (die.settled !== undefined) die.settled += shift;
    return true;
  }
  add(roll: TrayEvent) {
    this.advance(frameAt(roll.at));
    this.id = sequence(roll);
    const parent =
      roll.phase === "rolling" && roll.parent !== undefined
        ? this.dice.find((die) => die.source.id === roll.id && die.source.index === roll.parent)
        : undefined;
    applyRoll(this.dice, roll, (picked) => {
      if (this.dice.length === 0 && picked === undefined) {
        this.aspect = roll.aspect;
        this.walls = wallsOf(trayOf(this.aspect));
      }
      const bodies = createBodies(
        thrownSides(roll).map((sides) => kindBySides.get(sides)!),
        roll.seed ?? roll.id,
        trayOf(this.aspect),
        roll.launch,
        picked,
      );
      const bonus = bodies[0];
      if (parent && bonus) {
        const [x, y, z] = parent.position;
        bonus.position = [x, y + parent.sphere + bonus.sphere, z];
        bonus.velocity = [bonus.velocity[0], 5, bonus.velocity[2]];
      }
      const kept =
        roll.phase === "rolling"
          ? undefined
          : (roll.outcome?.physicalKept ?? rollResult(roll).kept);
      return bodies.map((body, index) =>
        Object.assign(picked ?? body, {
          ...body,
          ...identity(roll, index),
          mint: picked?.mint ?? identity(roll, index).flickSeed >>> 16,
          rethrown: picked !== undefined,
          settled: undefined,
          born: this.frame,
          slowFrames: 0,
          kept: kept?.[index] !== false,
        }),
      );
    });
  }
}
