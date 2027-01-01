import { play } from "cuelume";

import type { DieKind } from "./dice-solids";

import { sequence, type DiceLaunch, type Roll, type RollSource } from "../../src/dice-notation";
import { loadCoins } from "./coin-models";
import { ringCoin } from "./coin-sound";
import { drawAtlas, NUMERAL_FONT } from "./dice-atlas";
import { brandDiceColor, diceRgb } from "./dice-color";
import { addDieControl, createDiceTrash } from "./dice-controls";
import { meshOf } from "./dice-mesh";
import { flickHeight, FPS, trayOf } from "./dice-physics";
import { DicePlayback, dieKey, type BoardTray } from "./dice-playback";
import { popIn } from "./dice-pop";
import { createRenderer, type Model, type Pose, type Tier } from "./dice-renderer";
import { solid } from "./dice-solids";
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
  const shape = solid(kind);
  const { ball, core, r } = shape;
  // WARNING: A clearcoat highlight can obscure the entire numeric face of a d100.
  const coat = ball ? 0 : 1;
  const made = {
    atlas: drawAtlas(kind),
    coat,
    core,
    mesh: meshOf(shape),
    metal: false,
    rounding: r,
    smooth: ball ? BALL_SMOOTH : 0,
  };
  models.set(kind, made);
  return made;
}

/** onError receives failures during redraws outside a roll, including resizes and context restoration. */
export async function createDiceThrow(
  host: HTMLElement,
  trashZone: HTMLElement,
  onError: (error: unknown) => void,
): Promise<DiceThrow> {
  // WARNING: Wait for Outfit before drawing the atlas. Canvas would otherwise keep the fallback glyphs.
  const [coins] = await Promise.all([loadCoins(), document.fonts.load(NUMERAL_FONT, "0123456789")]);
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "pointer-events-none absolute inset-0 size-full";
  const trash = createDiceTrash(trashZone);
  const playback = new DicePlayback();
  const { world } = playback;
  const announced = new Set<number>();
  const brand = diceRgb(brandDiceColor());
  const dismissed = new Set<string>();
  const shown = new Map<string, Pose>();
  const controls = new Map<string, ReturnType<typeof addDieControl>>();
  let input: ThrowOptions;
  let history: BoardTray;
  const kept = new Map<number, boolean[]>();
  const completed = new Map<number, number>();
  let frameRequest = 0;
  let disposed = false;
  const lastImpactAt = { metal: -Infinity, plastic: -Infinity };

  async function reroll(die: (typeof world.dice)[number], sides: number, launch?: DiceLaunch) {
    const flick = launch && playback.release(die, sides, launch, performance.now());
    if (flick) requestTick();
    const accepted = await input.reroll(die.source, sides, world.aspect, launch).catch(() => false);
    if (!accepted && flick && playback.reject(flick)) requestTick();
    return accepted;
  }

  function redraw() {
    renderer.draw(
      Array.from(shown, ([key, pose]) => controls.get(key)?.lifted ?? pose),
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
      const { events, target, impact, moving, wake } = playback.advance(history, now);
      if (!document.hidden && gizmoSoundsEnabled()) {
        const { metal, plastic } = impact;
        if (plastic > 0.6 && now - lastImpactAt.plastic >= 45) {
          lastImpactAt.plastic = now;
          play("type", {
            emphasis: plastic > 4 ? "normal" : "subtle",
            volume: 0.14 + 0.26 * Math.min(1, plastic / 6),
          });
        }
        if (metal > 0.6 && now - lastImpactAt.metal >= 45) {
          lastImpactAt.metal = now;
          ringCoin(Math.min(1, metal / 6));
        }
      }
      const tray = trayOf(world.aspect);
      shown.clear();
      for (const d of world.dice) {
        const key = dieKey(d.source);
        const { position, rotation } = playback.pose(d, now);
        shown.set(key, {
          model: d.solid.kind === "d2" ? coins[d.mint % coins.length]! : modelOf(d.solid.kind),
          position,
          rotation,
          color: d.color ? diceRgb(d.color) : brand,
          size: d.rethrown
            ? d.size
            : d.size * popIn(Math.max(0, ((target - d.born) * 1000) / FPS)).scale,
          dimmed:
            (kept.get(d.source.id)?.[d.source.index] ?? d.kept) || d.settled === undefined ? 0 : 1,
        });
      }
      for (const key of dismissed) {
        if (!shown.delete(key)) dismissed.delete(key);
      }
      const pending = new Set(history.pending);
      for (const roll of events) if (roll.phase === "rolling") pending.add(roll.id);
      for (const [id, last] of completed) {
        if (world.id >= last) pending.delete(id);
        else pending.add(id);
      }
      if (input.failedId !== undefined) pending.delete(input.failedId);
      const present = new Set<string>();
      for (const die of world.dice) {
        if (
          !die.asleep ||
          die.source.id < 0 ||
          pending.has(die.source.id) ||
          playback.correcting(die)
        )
          continue;
        const key = dieKey(die.source);
        const pose = shown.get(key);
        if (!pose) continue;
        present.add(key);
        const control = controls.get(key);
        if (control) {
          const { position, rotation } = control.original;
          if (
            position.every((n, i) => n === die.position[i]) &&
            rotation.every((n, i) => n === die.rotation[i])
          )
            continue;
          control.remove();
        }
        const sides = Number(die.solid.kind.slice(1));
        controls.set(
          key,
          addDieControl(
            host,
            pose,
            tray,
            flickHeight(die.sphere),
            redrawSafely,
            input.nameDie(sides),
            trash,
            () => {
              dismissed.add(key);
              requestTick();
            },
            (launch) => reroll(die, sides, launch),
          ),
        );
      }
      for (const [key, control] of controls)
        if (!present.has(key)) {
          control.remove();
          controls.delete(key);
        }
      redraw();
      for (const roll of [...events, ...world.dice.map((die) => die.source)]) {
        if (
          !announced.has(roll.id) &&
          (completed.get(roll.id) ?? Infinity) <= world.id &&
          !world.dice.some((d) => d.source.id === roll.id && (!d.asleep || playback.correcting(d)))
        ) {
          announced.add(roll.id);
          input.settled(roll.id);
        }
      }
      if (moving) frameRequest = requestAnimationFrame(tick);
      else if (wake !== undefined)
        timer = setTimeout(requestTick, Math.max(1, ((wake - target) * 1000) / FPS));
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
      history = next;
      input = options;
      kept.clear();
      completed.clear();
      for (const roll of options.receipts) {
        completed.set(roll.id, roll.lastThrow ?? sequence(roll));
        if (roll.outcome) kept.set(roll.id, roll.outcome.physicalKept ?? roll.outcome.kept);
      }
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
