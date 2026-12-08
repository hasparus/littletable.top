import { play } from "cuelume";

import type { DieKind } from "./dice-solids";

import { type DiceLaunch, type Roll, rollResult, type RollSource } from "../../src/dice-notation";
import { LIVE_DICE_MS, MAX_DICE } from "../../src/limits";
import { drawAtlas, NUMERAL_FONT } from "./dice-atlas";
import { brandDiceColor, diceRgb } from "./dice-color";
import { addDiceControls } from "./dice-controls";
import { blend, lerp, multiply, type Quat, scale, sub, type Vec } from "./dice-math";
import { meshOf } from "./dice-mesh";
import { BASE_TRAY, FPS, FRAME_STRIDE, type NearbyDie, type Tray, trayOf } from "./dice-physics";
import { POP_IN, popIn } from "./dice-pop";
import { createRenderer, eyeOf, type Model, type Pose, type Rgb, type Tier } from "./dice-renderer";
import { solid } from "./dice-solids";
import { bodiesOf, cameraFacingOf, type Planned, throwDice } from "./dice-throw";
import { gizmoSoundsEnabled } from "./gizmo-feedback";

type ThrowOptions = {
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
  roll: (roll: Roll, options: ThrowOptions) => Promise<void>;
  retain: (live: ReadonlySet<number>) => void;
};

const BALL_SMOOTH = 0.5;
const SETTLE_FADE_FRAMES = 15;
const SLICE_MS = 6;
const TIER_KEY = "tabletop.dice-tier";
const TRAY_CAPACITY = MAX_DICE * 3;

type TableDie = { at: number; color: Rgb; dimmed: number; sides: number; source: RollSource };
type TablePlan = {
  aspect?: number;
  at: number;
  dice: TableDie[];
  dimming: (number | null)[];
  facing: (Quat | null)[];
  length: number;
  newCount: number;
  planned: Planned;
  tray: Tray;
};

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

function dimFrom({ thrown }: Planned, kept: readonly boolean[]): (number | null)[] {
  return thrown.frames.map((frames, index) => {
    if (kept[index] !== false) return null;
    const last = frames.length - FRAME_STRIDE;
    const still = (at: number) =>
      [0, 2, 3, 4, 5, 6].every((k) => Math.abs(frames[at + k]! - frames[last + k]!) < 1e-9);
    let from = last;
    while (from >= FRAME_STRIDE && still(from - FRAME_STRIDE)) from -= FRAME_STRIDE;
    return from / FRAME_STRIDE;
  });
}

function posesAt(
  { dice, dimming, facing, newCount, planned }: TablePlan,
  frame: number,
  grown: number,
): Pose[] {
  const { bodies, numbering, thrown } = planned;
  return bodies.map((body, index) => {
    const frames = thrown.frames[index]!;
    const last = frames.length / FRAME_STRIDE - 1;
    const from = Math.min(Math.floor(frame), last) * FRAME_STRIDE;
    const to = Math.min(Math.floor(frame) + 1, last) * FRAME_STRIDE;
    const share = frame - Math.floor(frame);
    const position = (at: number): Vec => [frames[at]!, frames[at + 1]!, frames[at + 2]!];
    const rotation = (at: number): Quat => [
      frames[at + 3]!,
      frames[at + 4]!,
      frames[at + 5]!,
      frames[at + 6]!,
    ];
    const dim = dimming[index] ?? null;
    const shareIn = dim === null ? 0 : Math.min(Math.max((frame - dim) / SETTLE_FADE_FRAMES, 0), 1);
    const spun = multiply(blend(rotation(from), rotation(to), share), numbering[index]!);
    const correction = facing[index];
    return {
      color: dice[index]!.color,
      dimmed: index < newCount ? shareIn * shareIn * (3 - 2 * shareIn) : dice[index]!.dimmed,
      model: modelOf(body.kind),
      position: lerp(position(from), position(to), share),
      rotation: correction == null ? spun : multiply(correction, spun),
      size: thrown.sizes[index]! * (index < newCount ? grown : 1),
    };
  });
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
  let shown: Pose[] = [];
  const brand = diceRgb(brandDiceColor());
  let plan: TablePlan | undefined;
  let lastRoll = 0;
  let lastFrame = 0;
  let live: ReadonlySet<number> | undefined;
  let frameRequest = 0;
  let disposed = false;
  let planning = Promise.resolve<null>(null);
  let controls: ReturnType<typeof addDiceControls> | null = null;
  let latestInput: ThrowOptions | undefined;
  let lastImpactAt = -Infinity;
  const waiting: (() => void)[] = [];
  function redraw() {
    renderer.draw(
      shown,
      plan?.tray ?? BASE_TRAY,
      brand,
      document.querySelector(".tl-theme__dark") !== null,
    );
    controls?.measure();
  }
  const redrawSafely = () => {
    try {
      redraw();
    } catch (error) {
      onError(error);
    }
  };
  const renderer = createRenderer(canvas, {
    onRestored: redrawSafely,
    tier: forcedTier(),
  });
  host.append(canvas);
  host.dataset.diceTier = renderer.tier;
  const resized = new ResizeObserver(redrawSafely);
  resized.observe(host);

  function place(next: TablePlan, frame: number, grown: number) {
    lastFrame = frame;
    shown = posesAt(next, frame, grown).filter(
      (_, index) => live?.has(next.dice[index]!.source.id) !== false,
    );
    redraw();
  }

  function placeControls(next: TablePlan, input: ThrowOptions, focus: boolean) {
    controls?.remove();
    const dice = next.dice.filter(({ source }) => live?.has(source.id) !== false);
    controls = addDiceControls(host, shown, next.tray, redrawSafely, {
      nameDie: (index) => input.nameDie(dice[index]!.sides),
      reroll: (index, launch) => {
        const { source, sides } = dice[index]!;
        return input.reroll(source, sides, next.aspect, launch);
      },
    });
    controls.measure();
    if (focus) controls.focus();
  }

  function makePlan(roll: Roll, ready: (plan: TablePlan) => void, failed: (error: Error) => void) {
    const previous = plan;
    const frame = previous
      ? Math.min(previous.length, (Math.max(0, roll.at - previous.at) * FPS) / 1000)
      : 0;
    const prior = previous ? posesAt(previous, frame, 1) : [];
    const following = previous && frame < previous.length ? posesAt(previous, frame + 1, 1) : [];
    const nearby: NearbyDie[] = [];
    const older: TableDie[] = [];
    let pickedUp: Pose | undefined;
    for (const [index, die] of (previous?.dice ?? []).entries()) {
      if (die.at + LIVE_DICE_MS <= roll.at) continue;
      const pose = prior[index]!;
      if (die.source.id === roll.rerollOf?.id && die.source.index === roll.rerollOf.index) {
        pickedUp = pose;
        continue;
      }
      if (nearby.length >= TRAY_CAPACITY - roll.dice.length) continue;
      older.push({ ...die, dimmed: pose.dimmed });
      nearby.push({
        kind: previous!.planned.bodies[index]!.kind,
        position: pose.position,
        rotation: pose.rotation,
        size: pose.size,
        velocity: following[index] && scale(sub(following[index]!.position, pose.position), FPS),
      });
    }
    const aspect = previous && (older.length > 0 || pickedUp) ? previous.aspect : roll.aspect;
    const tray = trayOf(aspect);
    const color = roll.color === undefined ? brand : diceRgb(roll.color);
    const dice = [
      ...roll.dice.map(({ sides }, index) => ({
        at: roll.at,
        color,
        dimmed: 0,
        sides,
        source: { id: roll.id, index },
      })),
      ...older,
    ];
    const newCount = roll.dice.length;
    const run = throwDice(roll.dice, roll.seed ?? roll.id, {
      launch: roll.launch,
      nearby,
      size: pickedUp?.size,
      tray,
    });
    const unprepared = [...new Set(bodiesOf(roll.dice).map(({ kind }) => kind))];
    const advance = () => {
      if (disposed) return failed(new Error("Dice tray was disposed"));
      try {
        // WARNING: Prepare the meshes in separate frames before drawing the new throw.
        const kind = unprepared.shift();
        if (kind !== undefined && renderer.prepare(modelOf(kind), color)) redraw();
        if (unprepared.length > 0 || !run.advance(performance.now() + SLICE_MS)) {
          requestAnimationFrame(advance);
          return;
        }
        const planned = run.planned();
        const dimming = dimFrom(planned, rollResult(roll).kept);
        ready({
          aspect,
          at: roll.at,
          dice,
          dimming,
          facing: cameraFacingOf(planned, eyeOf(tray)).slice(0, newCount),
          length: Math.max(
            planned.thrown.frames[0]!.length / FRAME_STRIDE - 1,
            ...dimming.map((dim) => (dim === null ? 0 : dim + SETTLE_FADE_FRAMES)),
          ),
          newCount,
          planned,
          tray,
        });
      } catch (error) {
        failed(error instanceof Error ? error : new Error(String(error)));
      }
    };
    requestAnimationFrame(advance);
  }

  function playPlan(next: TablePlan, roll: Roll, input: ThrowOptions) {
    const focus =
      host.contains(document.activeElement) && document.activeElement?.matches(":focus-visible");
    cancelAnimationFrame(frameRequest);
    controls?.remove();
    controls = null;
    plan = next;
    lastRoll = roll.id;
    latestInput = input;
    let startedAt: number | undefined;
    let heardThrough = 0;
    const tick = (now: number) => {
      try {
        startedAt ??= now;
        const elapsed = now - startedAt;
        const frame = Math.min((elapsed * FPS) / 1000, next.length);
        const pop = popIn(elapsed);
        canvas.style.filter =
          renderer.tier === "full" && next.dice.length === next.newCount && pop.blur > 0.01
            ? `blur(${pop.blur}px)`
            : "";
        place(next, frame, roll.rerollOf ? 1 : pop.scale);
        const { impacts } = next.planned.thrown;
        let impact = 0;
        for (; heardThrough <= frame; heardThrough += 1) {
          impact = Math.max(impact, impacts?.[heardThrough] ?? 0);
        }
        if (
          impact > 0.6 &&
          now - lastImpactAt >= 45 &&
          !document.hidden &&
          navigator.userActivation?.hasBeenActive !== false &&
          gizmoSoundsEnabled()
        ) {
          lastImpactAt = now;
          play("type", {
            emphasis: impact > 4 ? "normal" : "subtle",
            volume: 0.14 + 0.26 * Math.min(1, impact / 6),
          });
        }
        if (frame < next.length || elapsed < POP_IN.ms) frameRequest = requestAnimationFrame(tick);
        else {
          placeControls(next, input, focus === true);
          for (const done of waiting.splice(0)) done();
        }
      } catch (error) {
        onError(error);
      }
    };
    frameRequest = requestAnimationFrame(tick);
  }

  return {
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frameRequest);
      controls?.remove();
      for (const resolve of waiting.splice(0)) resolve();
      resized.disconnect();
      renderer.dispose();
      canvas.remove();
    },
    retain(ids) {
      const before = live;
      live = ids;
      if (!plan || !plan.dice.some(({ source }) => before?.has(source.id) !== ids.has(source.id)))
        return;
      const input = latestInput;
      place(plan, lastFrame, 1);
      if (input && controls) placeControls(plan, input, false);
    },
    roll(roll, input) {
      const started = planning.then(async () => {
        if (disposed || roll.id <= lastRoll) return;
        const next = await new Promise<TablePlan>((resolve, reject) =>
          makePlan(roll, resolve, reject),
        );
        if (disposed) return;
        const settled = Promise.withResolvers<null>();
        waiting.push(() => settled.resolve(null));
        playPlan(next, roll, input);
        return settled;
      });
      planning = started.then(
        () => null,
        () => null,
      );
      return started.then(async (settled) => {
        await settled?.promise;
      });
    },
  };
}
