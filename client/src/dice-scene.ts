import { play } from "cuelume";

import type { DieKind } from "./dice-solids";
import type { BoardTray } from "./rolls";

import { sequence, type DiceLaunch, type Roll, type RollSource } from "../../src/dice-notation";
import { LIVE_DICE_MS } from "../../src/limits";
import { drawAtlas, NUMERAL_FONT } from "./dice-atlas";
import { brandDiceColor, diceRgb } from "./dice-color";
import { addDieControl } from "./dice-controls";
import { meshOf } from "./dice-mesh";
import { FPS, trayOf } from "./dice-physics";
import { popIn } from "./dice-pop";
import { createRenderer, type Model, type Pose, type Tier } from "./dice-renderer";
import { solid } from "./dice-solids";
import { DiceWorld, frameAt, sameDie, type Flick, type TraySnapshot } from "./dice-world";
import { gizmoSoundsEnabled } from "./gizmo-feedback";

type ThrowOptions = {
  receipts: Roll[];
  failedId?: number;
  settled: (id: number) => void;
  nameDie: (sides: number) => string;
  reroll: (
    source: RollSource,
    sides: number,
    aspect?: number,
    launch?: DiceLaunch,
  ) => Promise<boolean>;
};

export type DiceThrow = {
  dispose: () => void;
  sync: (tray: BoardTray, input: ThrowOptions) => void;
};
const BALL_SMOOTH = 0.5;
const TIER_KEY = "tabletop.dice-tier";

function forcedTier(): Tier | null {
  try {
    const forced = localStorage.getItem(TIER_KEY);
    return forced === "low" || forced === "full" ? forced : null;
  } catch {
    // WARNING: Reading localStorage can throw when the browser blocks storage.
    return null;
  }
}

const models = new Map<DieKind, Model>();

function modelOf(kind: DieKind): Model {
  const known = models.get(kind);
  if (known !== undefined) return known;
  const { ball, core, r } = solid(kind);
  // WARNING: A clearcoat highlight can obscure the entire numeric face of a d100.
  const coat = ball ? 0 : 1;
  const made = {
    atlas: drawAtlas(kind),
    coat,
    core,
    mesh: meshOf(kind),
    rounding: r,
    smooth: ball ? BALL_SMOOTH : 0,
  };
  models.set(kind, made);
  return made;
}

/** onError receives failures during redraws outside a roll, including resizes and context restoration. */
export async function createDiceThrow(
  host: HTMLElement,
  onError: (error: unknown) => void,
): Promise<DiceThrow> {
  // WARNING: Wait for Outfit before drawing the atlas. Canvas would otherwise keep the fallback glyphs.
  await document.fonts.load(NUMERAL_FONT, "0123456789");
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "pointer-events-none absolute inset-0 size-full";
  const world = new DiceWorld();
  const applied = new Set<number>();
  const announced = new Set<number>();
  const brand = diceRgb(brandDiceColor());
  let shown: Pose[] = [];
  const controls = new Map<DiceWorld["dice"][number], ReturnType<typeof addDieControl>>();
  let input: ThrowOptions;
  let history: BoardTray;
  const kept = new Map<number, boolean[]>();
  const completed = new Map<number, number>();
  let frameRequest = 0;
  let contiguous = 0;
  let disposed = false;
  let lastImpactAt = -Infinity;
  let releaseOffset = -Infinity;

  const flicks = new Set<Flick>();
  let localId = 0;
  let before: TraySnapshot | undefined;
  let rejected = false;

  function offset() {
    // WARNING: Leave a short delivery window so peers insert ordinary rolls on the same physics tick.
    return Math.max(history.serverTime - history.received - 120, releaseOffset);
  }

  function alignRelease(at: number, released: number) {
    const firstStep = ((frameAt(at) + 1) * 1000) / FPS;
    releaseOffset = Math.max(releaseOffset, firstStep - released);
  }

  async function reroll(die: DiceWorld["dice"][number], sides: number, launch?: DiceLaunch) {
    const { source, color, flickSeed } = die;
    if (!launch) return input.reroll(source, sides, world.aspect);
    const released = performance.now();
    const flick: Flick = {
      id: --localId,
      phase: "rolling",
      dice: [{ sides }],
      launch,
      rerollOf: source,
      released,
      at: Math.max(released + offset(), Math.ceil((world.frame * 1000) / FPS)),
      seed: flickSeed ?? source.id,
      color,
      name: "",
      sub: "",
    };
    if (world.dice.every((d) => d.asleep)) alignRelease(flick.at, released);
    flicks.add(flick);
    requestTick();
    const accepted = await input.reroll(source, sides, world.aspect, launch).catch(() => false);
    if (!accepted && flicks.delete(flick)) {
      rejected = true;
      requestTick();
    }
    return accepted;
  }

  function redraw() {
    renderer.draw(
      shown.map((pose, i) => controls.get(world.dice[i]!)?.lifted ?? pose),
      trayOf(world.aspect),
      brand,
      document.querySelector(".tl-theme__dark") !== null,
    );
    for (const control of controls.values()) control.measure();
  }
  function redrawSafely() {
    try {
      redraw();
    } catch (error) {
      onError(error);
    }
  }
  const renderer = createRenderer(canvas, { onRestored: redrawSafely, tier: forcedTier() });
  host.append(canvas);
  host.dataset.diceTier = renderer.tier;
  const resized = new ResizeObserver(redrawSafely);
  resized.observe(host);

  function remember(id: number) {
    applied.add(id);
    if (id === contiguous + 1) contiguous = id;
  }

  function tick(now: number) {
    frameRequest = 0;
    if (disposed) return;
    try {
      const target = frameAt(now + offset());
      const events = history.events.filter((roll) => frameAt(roll.at) <= target);
      const arriving = before && events.find((roll) => sequence(roll) > world.id);
      if (before && (rejected || arriving)) {
        const [flick] = flicks;
        if (
          !rejected &&
          arriving &&
          flick &&
          flicks.size === 1 &&
          world.confirmFlick(before, flick, arriving)
        ) {
          remember(world.id);
        } else world.restore(before);
        before = undefined;
      }
      rejected = false;
      const recover =
        contiguous < history.base.id ||
        events.some(
          (roll) =>
            sequence(roll) <= world.id &&
            sequence(roll) > history.base.id &&
            !applied.has(sequence(roll)),
        ) ||
        events.some((roll) => sequence(roll) > world.id && frameAt(roll.at) < world.frame);
      if (recover) {
        before = undefined;
        contiguous = history.base.id;
        world.restore(history.base);
        applied.clear();
      }
      for (const roll of events) {
        if (sequence(roll) <= world.id) continue;
        world.add(roll);
        remember(world.id);
      }
      for (const flick of flicks) {
        if (world.dice.some((d) => d.source.id === flick.id)) continue;
        if (!world.dice.some((d) => sameDie(d.source, flick.rerollOf))) {
          flicks.delete(flick);
          continue;
        }
        before ??= world.snapshot();
        // WARNING: Keep the journal cursor on the last confirmed throw.
        world.add({ ...flick, seq: world.id });
      }
      const audible = target - world.frame <= FPS / 4;
      const impact = world.advance(target);
      if (
        impact > 0.6 &&
        audible &&
        !recover &&
        now - lastImpactAt >= 45 &&
        !document.hidden &&
        gizmoSoundsEnabled()
      ) {
        lastImpactAt = now;
        play("type", {
          emphasis: impact > 4 ? "normal" : "subtle",
          volume: 0.14 + 0.26 * Math.min(1, impact / 6),
        });
      }
      const tray = trayOf(world.aspect);
      const moving = world.dice.some((die) => !die.asleep);
      shown = world.dice.map((d) => ({
        model: modelOf(d.solid.kind),
        position: d.position,
        rotation: d.rotation,
        color: d.color ? diceRgb(d.color) : brand,
        size: d.rethrown
          ? d.size
          : d.size * popIn(Math.max(0, ((target - d.born) * 1000) / FPS)).scale,
        dimmed:
          (kept.get(d.source.id)?.[d.source.index] ?? d.kept) || d.settled === undefined ? 0 : 1,
      }));
      const pending = new Set(history.pending);
      for (const flick of flicks) pending.add(flick.id);
      for (const roll of events) if (roll.phase === "rolling") pending.add(roll.id);
      for (const [id, last] of completed) {
        if (world.id >= last) pending.delete(id);
        else pending.add(id);
      }
      if (input.failedId !== undefined) pending.delete(input.failedId);
      const present = new Set(world.dice);
      for (const [die, control] of controls) {
        if (
          die.asleep &&
          !pending.has(die.source.id) &&
          present.has(die) &&
          die.position === control.original.position &&
          die.rotation === control.original.rotation
        )
          continue;
        control.remove();
        controls.delete(die);
      }
      for (const [i, die] of world.dice.entries()) {
        if (!die.asleep || pending.has(die.source.id) || controls.has(die)) continue;
        const sides = Number(die.solid.kind.slice(1));
        controls.set(
          die,
          addDieControl(host, shown[i]!, tray, redrawSafely, input.nameDie(sides), (launch) =>
            reroll(die, sides, launch),
          ),
        );
      }
      redraw();
      for (const roll of [...events, ...world.dice.map((die) => die.source)]) {
        if (
          !announced.has(roll.id) &&
          (completed.get(roll.id) ?? Infinity) <= world.id &&
          !world.dice.some((d) => d.source.id === roll.id && !d.asleep)
        ) {
          announced.add(roll.id);
          input.settled(roll.id);
        }
      }
      if (!moving && events.length === history.events.length) releaseOffset = -Infinity;
      if (moving) frameRequest = requestAnimationFrame(tick);
      else if (events.length < history.events.length)
        timer = setTimeout(
          requestTick,
          Math.max(1, ((frameAt(history.events[events.length]!.at) - target) * 1000) / FPS),
        );
      else if (world.dice.length > 0) {
        timer = setTimeout(
          requestTick,
          Math.max(1, ((world.dice[0]!.born + frameAt(LIVE_DICE_MS) - target) * 1000) / FPS),
        );
      }
    } catch (error) {
      onError(error);
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  function requestTick() {
    clearTimeout(timer);
    if (!frameRequest && !disposed) frameRequest = requestAnimationFrame(tick);
  }
  return {
    sync(next, options) {
      for (const flick of flicks) {
        const receipt = next.events.find(
          (roll) => roll.rerollOf && sameDie(roll.rerollOf, flick.rerollOf),
        );
        if (receipt) alignRelease(receipt.at, flick.released);
      }
      const latest = next.events.at(-1);
      if (
        latest?.phase === "rolling" &&
        latest.rerollOf &&
        sequence(latest) === world.id + 1 &&
        world.dice.every((die) => die.asleep)
      )
        releaseOffset = Math.max(releaseOffset, latest.at - performance.now());
      history = next;
      input = options;
      kept.clear();
      completed.clear();
      for (const roll of options.receipts) {
        completed.set(roll.id, roll.lastThrow ?? sequence(roll));
        if (roll.outcome) kept.set(roll.id, roll.outcome.physicalKept ?? roll.outcome.kept);
      }
      for (const id of applied) if (id <= next.base.id) applied.delete(id);
      for (const id of announced) if (!completed.has(id)) announced.delete(id);
      requestTick();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameRequest);
      clearTimeout(timer);
      for (const control of controls.values()) control.remove();
      resized.disconnect();
      renderer.dispose();
      canvas.remove();
    },
  };
}
