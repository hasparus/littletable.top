import {
  sequence,
  type DiceLaunch,
  type RollSource,
  type TrayEvent,
} from "../../src/dice-notation";
import { LIVE_DICE_MS } from "../../src/limits";
import { lerp, multiply, normalizeQuat } from "./dice-math";
import { silence } from "./dice-physics";
import { DiceWorld, frameAt, sameDie, type Flick, type TraySnapshot } from "./dice-world";
import { FPS } from "./table-physics";

export type BoardTray = {
  base: TraySnapshot;
  events: TrayEvent[];
  pending?: number[];
  serverTime: number;
  received: number;
};

type Die = DiceWorld["dice"][number];
type Transform = Pick<Die, "position" | "rotation">;
const CORRECTION_MS = 150;
export const dieKey = ({ id, index }: RollSource) => id + ":" + index;

function correction(from: Transform, to: Transform) {
  const [x, y, z, w] = to.rotation;
  const [a, b, c, d] = multiply(from.rotation, [-x, -y, -z, w]);
  if (Math.abs(d) > 0.999999 && from.position.every((v, i) => v === to.position[i])) return;
  return (die: Die, t: number) => {
    const remaining = 1 - t;
    const turn = normalizeQuat([
      a * remaining,
      b * remaining,
      c * remaining,
      d * remaining + (d < 0 ? -t : t),
    ]);
    return {
      position: lerp(from.position, die.position, t),
      rotation: multiply(turn, die.rotation),
    };
  };
}

export class DicePlayback {
  readonly world = new DiceWorld();
  private localId = 0;
  private flicks = new Set<Flick>();
  private applied: number[] = [];
  private base?: TraySnapshot;
  private before?: { state: TraySnapshot; index: number; flick: Flick };
  private clock?: { frame: number; start: number };
  private corrections = new Map<string, (die: Die, t: number) => Transform>();
  private correctedAt = -Infinity;
  private offset = 0;

  release(die: Die, sides: number, launch: DiceLaunch, now: number) {
    const flick: Flick = {
      id: --this.localId,
      phase: "rolling",
      dice: [{ sides }],
      launch,
      rerollOf: die.source,
      released: now,
      at: Math.ceil((Math.max(this.target(now), this.world.frame) * 1000) / FPS),
      seed: die.flickSeed ?? die.source.id,
      color: die.color,
      name: "",
      sub: "",
    };
    this.flicks.add(flick);
    return flick;
  }

  reject(flick: Flick) {
    if (!this.flicks.has(flick)) return false;
    flick.refused = true;
    return true;
  }

  private target(now: number) {
    const room = frameAt(now + this.offset);
    if (!this.clock) return room;
    return Math.max(room, this.clock.frame + frameAt(now - this.clock.start));
  }

  private start(frame: number, start: number, now: number) {
    if (frame + frameAt(now - start) >= this.target(now)) this.clock = { frame, start };
  }

  pose(die: Die, now: number) {
    const adjust = this.corrections.get(dieKey(die.source));
    return adjust ? adjust(die, (now - this.correctedAt) / CORRECTION_MS) : die;
  }

  correcting(die: Die) {
    return this.corrections.has(dieKey(die.source));
  }

  advance(history: BoardTray, now: number) {
    const { world } = this;
    const previousTarget = this.target(now);
    if (now - this.correctedAt >= CORRECTION_MS) this.corrections.clear();
    // WARNING: Allow ordinary room messages time to arrive before their physics tick.
    this.offset = history.serverTime - history.received - 120;
    const replacements = new Map<number, RollSource>();
    const latest = history.events.at(-1);
    if (
      latest?.rerollOf &&
      sequence(latest) === world.id + 1 &&
      world.dice.every((d) => d.asleep)
    ) {
      this.start(frameAt(latest.at), now, now);
    }
    for (const flick of this.flicks) {
      const receipt = history.events.find((r) => r.rerollOf && sameDie(r.rerollOf, flick.rerollOf));
      if (
        receipt ||
        flick.refused ||
        (history.base.id >= flick.rerollOf.id &&
          !history.base.dice.some((d) => sameDie(d.source, flick.rerollOf)) &&
          !history.events.some((r) => r.id === flick.rerollOf.id))
      ) {
        this.flicks.delete(flick);
        replacements.set(flick.id, receipt ? { id: receipt.id, index: 0 } : flick.rerollOf);
        if (!receipt) continue;
      }
      // WARNING: A frame's timestamp can precede the pointerup that scheduled it.
      flick.released = Math.min(flick.released, now);
      this.start(frameAt(receipt?.at ?? flick.at) + 1, flick.released, now);
    }
    const target = Math.max(this.target(now), world.frame);
    const events = history.events.filter((r) => frameAt(r.at) <= target);
    const timeline: (TrayEvent | Flick)[] =
      this.flicks.size > 0 ? [...events, ...this.flicks].sort((a, b) => a.at - b.at) : events;
    const replay = this.apply(history.base, timeline, previousTarget, now, replacements);
    const audible = target - world.frame <= FPS / 4 && !replay;
    const impact = world.advance(target);
    if (replay) {
      this.corrections.clear();
      this.correctedAt = now;
      for (const die of world.dice) {
        const key = dieKey(die.source);
        const from = replay.get(key);
        const adjust = from && correction(from, die);
        if (adjust) this.corrections.set(key, adjust);
      }
    }
    const moving = world.dice.some((d) => !d.asleep) || this.corrections.size > 0;
    const next = history.events[events.length];
    if (!moving && !next) this.clock = undefined;
    const oldest = world.dice[0];
    const expiry = oldest && oldest.born + frameAt(LIVE_DICE_MS);
    const wake = next ? Math.min(frameAt(next.at), expiry ?? Infinity) : expiry;
    return { events, target, impact: audible ? impact : silence(), moving, wake };
  }

  private apply(
    base: TraySnapshot,
    timeline: (TrayEvent | Flick)[],
    previousTarget: number,
    now: number,
    replacements: Map<number, RollSource>,
  ) {
    const { world, applied, before } = this;
    const next = timeline[applied.length];
    let replay: Map<string, Transform> | undefined;
    const changed = applied.findIndex((id, i) => !timeline[i] || sequence(timeline[i]!) !== id);
    const late = next && frameAt(next.at) < world.frame;
    const receipt = before && timeline[before.index];
    if (
      this.base === base &&
      before &&
      changed === before.index &&
      receipt &&
      applied.length === before.index + 1 &&
      !next &&
      world.confirmFlick(before.state, before.flick, receipt)
    ) {
      applied[changed] = world.id;
      this.before = undefined;
    } else if (this.base !== base || changed !== -1 || late) {
      if (this.base && world.dice.length > 0) {
        world.advance(previousTarget);
        replay = new Map();
        for (const die of world.dice) {
          const key = dieKey(replacements.get(die.source.id) ?? die.source);
          const { position, rotation } = this.pose(die, now);
          replay.set(key, { position, rotation });
        }
      }
      const checkpoint =
        this.base === base &&
        before &&
        (changed === -1 || changed >= before.index) &&
        frameAt(timeline[before.index]?.at ?? Infinity) >= before.state.frame
          ? before
          : undefined;
      world.restore(checkpoint?.state ?? base);
      applied.length = checkpoint?.index ?? 0;
      this.base = base;
      this.before = undefined;
    }
    for (let i = applied.length; i < timeline.length; i++) {
      const roll = timeline[i]!;
      if ("released" in roll) {
        this.before ??= { state: world.snapshot(), index: i, flick: roll };
        world.add({ ...roll, seq: world.id });
      } else world.add(roll);
      applied.push(sequence(roll));
    }
    return replay;
  }
}
