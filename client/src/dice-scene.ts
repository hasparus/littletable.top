import { play } from "cuelume";

import type { DiceLaunch, RollSource } from "../../src/dice-notation";
import type { DieKind } from "./dice-solids";
import type { BoardTray } from "./rolls";

import { LIVE_DICE_MS } from "../../src/limits";
import { drawAtlas, NUMERAL_FONT } from "./dice-atlas";
import { brandDiceColor, diceRgb } from "./dice-color";
import { addDieControl } from "./dice-controls";
import { multiply, normalize, rotationBetween, sub } from "./dice-math";
import { meshOf } from "./dice-mesh";
import { FPS, trayOf } from "./dice-physics";
import { popIn } from "./dice-pop";
import { createRenderer, eyeOf, type Model, type Pose, type Tier } from "./dice-renderer";
import { solid } from "./dice-solids";
import { DiceWorld, frameAt } from "./dice-world";
import { gizmoSoundsEnabled } from "./gizmo-feedback";

type ThrowOptions = {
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
  let frameRequest = 0;
  let restoreCheckpoint = false;
  let disposed = false;
  let lastImpactAt = -Infinity;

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
      const target = frameAt(history.serverTime + now - history.received - 120);
      const events = history.events.filter((roll) => frameAt(roll.at) <= target);
      const recover =
        restoreCheckpoint ||
        world.id < history.base.id ||
        events.some(
          (roll) => roll.id <= world.id && roll.id > history.base.id && !applied.has(roll.id),
        ) ||
        events.some((roll) => roll.id > world.id && frameAt(roll.at) < world.frame);
      if (recover) {
        restoreCheckpoint = false;
        world.restore(history.base);
        applied.clear();
      }
      for (const roll of events) {
        if (roll.id <= world.id) continue;
        world.add(roll);
        applied.add(roll.id);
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
      const moving = world.dice.some(
        (d) => !d.asleep || (d.settled !== undefined && !d.kept && target - d.settled < 15),
      );
      shown = world.dice.map((d) => {
        let rotation = d.numbered ? multiply(d.rotation, d.numbered) : d.rotation;
        if (d.ball && d.numbered && d.asleep)
          rotation = multiply(
            rotationBetween([0, 1, 0], normalize(sub(eyeOf(tray), d.position))),
            rotation,
          );
        return {
          model: modelOf(d.solid.kind),
          position: d.position,
          rotation,
          color: d.color ? diceRgb(d.color) : brand,
          size: d.rethrown
            ? d.size
            : d.size * popIn(Math.max(0, ((target - d.born) * 1000) / FPS)).scale,
          dimmed:
            d.kept || d.settled === undefined
              ? 0
              : Math.min(1, Math.max(0, (target - d.settled) / 15)),
        };
      });
      const present = new Set(world.dice);
      for (const [die, control] of controls) {
        if (die.asleep && present.has(die)) continue;
        control.remove();
        controls.delete(die);
      }
      for (const [i, die] of world.dice.entries()) {
        if (!die.asleep || controls.has(die)) continue;
        const sides = Number(die.solid.kind.slice(1));
        controls.set(
          die,
          addDieControl(host, shown[i]!, tray, redrawSafely, input.nameDie(sides), (launch) =>
            input.reroll(die.source, sides, world.aspect, launch),
          ),
        );
      }
      redraw();
      for (const roll of events) {
        if (
          !announced.has(roll.id) &&
          !world.dice.some((d) => d.source.id === roll.id && !d.numbered)
        ) {
          announced.add(roll.id);
          input.settled(roll.id);
        }
      }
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
      if (next.base.id > (history?.base.id ?? 0) && !applied.has(next.base.id))
        restoreCheckpoint = true;
      history = next;
      input = options;
      for (const id of applied) if (id <= next.base.id) applied.delete(id);
      for (const id of announced) if (id <= next.base.id) announced.delete(id);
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
