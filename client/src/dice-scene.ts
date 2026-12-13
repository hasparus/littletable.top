import { play } from "cuelume";

import type { DieKind } from "./dice-solids";
import type { BoardTray } from "./rolls";

import { sequence, type DiceLaunch, type Roll, type RollSource } from "../../src/dice-notation";
import { LIVE_DICE_MS } from "../../src/limits";
import { drawAtlas, NUMERAL_FONT } from "./dice-atlas";
import { brandDiceColor, diceRgb } from "./dice-color";
import { addDieControl } from "./dice-controls";
import { add, scale, sub, type Vec } from "./dice-math";
import { meshOf } from "./dice-mesh";
import { flickPosition, FLICK_SPEED, FPS, trayOf, type Tray } from "./dice-physics";
import { popIn } from "./dice-pop";
import { createRenderer, type Model, type Pose, type Tier } from "./dice-renderer";
import { solid } from "./dice-solids";
import { DiceWorld, frameAt } from "./dice-world";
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
const TIER_KEY = "tabletop.dice-tier";
const BALL_SMOOTH = 0.5;
const RELEASE_MS = 100;
const CATCH_UP_FRAMES = 8;
type Die = DiceWorld["dice"][number];

// WARNING: Move only the held pose until the room supplies the shared throw. Advancing the world here would move other players’ dice.
function previewFlick(die: Die, tray: Tray, launch: DiceLaunch, held: Pose) {
  const at = performance.now();
  const { source } = die;
  const from = held.position;
  const origin = flickPosition(launch, tray, die.sphere);
  const limit = (value: number, span: number) => {
    const edge = span / 2 - die.sphere;
    return Math.max(-edge, Math.min(edge, value));
  };
  return (time: number, frame: number) => {
    if (source === die.source) {
      if (!die.asleep) return;
      const t = Math.min(1, (time - at) / RELEASE_MS);
      const travel = FLICK_SPEED * (RELEASE_MS / 1000) * t * (1 - t / 2);
      held.position = [
        limit(origin[0] + launch.vx * travel, tray.width),
        from[1] + (origin[1] - from[1]) * t,
        limit(origin[2] + launch.vz * travel, tray.depth),
      ];
      return { position: die.position, moving: t < 1 };
    }
    const remaining = 1 - (frame - die.born) / CATCH_UP_FRAMES;
    if (remaining <= 0 || die.asleep) return;
    const [x, y, z] = add(die.position, scale(sub(held.position, origin), remaining));
    const position: Vec = [limit(x, tray.width), y, limit(z, tray.depth)];
    return { position, moving: true };
  };
}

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
  const controls = new Map<Die, ReturnType<typeof addDieControl>>();
  const releases = new WeakMap<Die, ReturnType<typeof previewFlick>>();
  let input: ThrowOptions;
  let history: BoardTray;
  const kept = new Map<number, boolean[]>();
  const completed = new Map<number, number>();
  let frameRequest = 0;
  let contiguous = 0;
  let disposed = false;
  let lastImpactAt = -Infinity;
  let releaseOffset = -Infinity;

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

  function tick(now: number) {
    frameRequest = 0;
    if (disposed) return;
    try {
      // WARNING: Leave a short delivery window so peers insert ordinary rolls on the same physics tick.
      const target = frameAt(
        now + Math.max(history.serverTime - history.received - 120, releaseOffset),
      );
      const events = history.events.filter((roll) => frameAt(roll.at) <= target);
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
        contiguous = history.base.id;
        world.restore(history.base);
        applied.clear();
      }
      for (const roll of events) {
        if (sequence(roll) <= world.id) continue;
        world.add(roll);
        applied.add(sequence(roll));
        if (sequence(roll) === contiguous + 1) contiguous = sequence(roll);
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
      let moving = world.dice.some((die) => !die.asleep);
      const time = performance.now();
      function position(die: Die) {
        const preview = releases.get(die);
        if (!preview) return die.position;
        const pose = preview(time, world.frame);
        if (!pose) releases.delete(die);
        if (pose?.moving) moving = true;
        return pose?.position ?? die.position;
      }
      shown = world.dice.map((d) => ({
        model: modelOf(d.solid.kind),
        position: position(d),
        rotation: d.rotation,
        color: d.color ? diceRgb(d.color) : brand,
        size: d.rethrown
          ? d.size
          : d.size * popIn(Math.max(0, ((target - d.born) * 1000) / FPS)).scale,
        dimmed:
          (kept.get(d.source.id)?.[d.source.index] ?? d.kept) || d.settled === undefined ? 0 : 1,
      }));
      const pending = new Set(history.pending);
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
          addDieControl(
            host,
            shown[i]!,
            tray,
            redrawSafely,
            input.nameDie(sides),
            async (launch, held) => {
              if (launch && held) {
                releases.set(die, previewFlick(die, tray, launch, held));
                requestTick();
              }
              const accepted = await input
                .reroll(die.source, sides, world.aspect, launch)
                .catch(() => false);
              if (!accepted) releases.delete(die);
              return accepted;
            },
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
