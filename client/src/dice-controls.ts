import type { DiceLaunch } from "../../src/dice-notation";
import type { Vec } from "./dice-math";
import type { Pose } from "./dice-renderer";

import { flickReach, FLICK_SPEED, liftedRotation, type Tray } from "./dice-physics";
import { diceScreen } from "./dice-renderer";

const DRAG_THRESHOLD = 4;
const SPEED_SAMPLE_MS = 100;
const clamp = (value: number, reach = 1) => Math.max(-reach, Math.min(value, reach));

type Sample = { at: number; position: Vec };
type Grip = {
  moved: boolean;
  original: Pose;
  pointer: number;
  samples: Sample[];
  x: number;
  y: number;
};

export function createDiceTrash(zone: HTMLElement) {
  const held = new Map<number, boolean>();

  function update(pointer: number, over?: boolean) {
    if (over === undefined) held.delete(pointer);
    else held.set(pointer, over);
    zone.toggleAttribute("data-held", held.size > 0);
    zone.toggleAttribute("data-over", [...held.values()].some(Boolean));
  }

  return {
    hold: (pointer: number) => update(pointer, false),
    release: (pointer: number) => update(pointer),
    move(event: PointerEvent) {
      const { left, right, top, bottom } = zone.getBoundingClientRect();
      const { clientX: x, clientY: y, pointerId } = event;
      const over = x >= left && x < right && y >= top && y < bottom;
      if (held.get(pointerId) !== over) update(pointerId, over);
      return over ? { x: (left + right) / 2, y: (top + bottom) / 2 } : null;
    },
  };
}

/** Hit-tests the projected surfaces of settled dice and drags them in a raised plane. */
export function addDieControl(
  host: HTMLElement,
  original: Pose,
  tray: Tray,
  height: number,
  redraw: () => void,
  label: string,
  trash: ReturnType<typeof createDiceTrash>,
  dismiss: () => void,
  reroll: (launch?: DiceLaunch) => Promise<boolean>,
) {
  const screen = () => diceScreen(host.clientWidth, host.clientHeight, tray);
  const reach = flickReach(tray);
  let grip: Grip | null = null;
  let lifted: Pose | undefined;
  let pending = false;
  let removed = false;

  async function roll(launch?: DiceLaunch) {
    if (pending || removed) return;
    pending = true;
    button.setAttribute("aria-disabled", "true");
    const accepted = await reroll(launch).catch(() => false);
    if (!removed && !accepted) {
      pending = false;
      button.removeAttribute("aria-disabled");
      if (lifted) {
        lifted = undefined;
        redraw();
      }
    }
  }

  function move(event: PointerEvent, held: Grip) {
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    if (!held.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    held.moved = true;
    if (host.clientWidth === 0 || host.clientHeight === 0) return;
    const view = screen();
    const from = held.original.position;
    const origin = view.project(from);
    const pointer = view.atHeight({ x: origin.x + dx, y: origin.y + dy }, height);
    const [x, y, z] = pointer;
    const target = trash.move(event);
    const bounds = target && host.getBoundingClientRect();
    const position: Vec =
      target && bounds
        ? view.atHeight({ x: target.x - bounds.left, y: target.y - bounds.top }, height)
        : [clamp(x, reach.x), y, clamp(z, reach.z)];
    lifted = {
      ...held.original,
      position,
      rotation: liftedRotation(held.original, position),
    };
    held.samples = held.samples.filter(({ at }) => at >= event.timeStamp - SPEED_SAMPLE_MS);
    held.samples.push({ at: event.timeStamp, position: pointer });
    return target !== null;
  }

  function finish(event: PointerEvent, held: Grip) {
    const discard = move(event, held);
    trash.release(held.pointer);
    grip = null;
    if (discard) return dismiss();
    if (!held.moved || !lifted) return;
    const [x, , z] = lifted.position;
    const recent = held.samples[0];
    const [pointerX, , pointerZ] = held.samples.at(-1)!.position;
    const seconds =
      recent === undefined ? 1 : Math.max(0.015, (event.timeStamp - recent.at) / 1000);
    const speedX = (pointerX - (recent?.position[0] ?? pointerX)) / seconds;
    const speedZ = (pointerZ - (recent?.position[2] ?? pointerZ)) / seconds;
    void roll({
      vx: clamp(speedX / FLICK_SPEED),
      vz: clamp(speedZ / FLICK_SPEED),
      x: x / reach.x,
      z: z / reach.z,
    });
  }

  const button = document.createElement("button");
  button.type = "button";
  button.dataset.dieObject = "";
  button.setAttribute("aria-label", label);
  button.className =
    "pointer-events-auto absolute touch-none cursor-grab bg-transparent select-none focus-visible:bg-border-focus/30 focus-visible:outline-none active:cursor-grabbing";
  button.addEventListener("pointerdown", (event) => {
    if (pending || grip !== null || event.button !== 0) return;
    event.preventDefault();
    const view = screen();
    const pointer = view.atHeight(view.project(original.position), height);
    grip = {
      moved: false,
      original,
      pointer: event.pointerId,
      samples: [{ at: event.timeStamp, position: pointer }],
      x: event.clientX,
      y: event.clientY,
    };
    button.setPointerCapture(event.pointerId);
    trash.hold(event.pointerId);
  });
  button.addEventListener("pointermove", (event) => {
    if (grip?.pointer !== event.pointerId) return;
    move(event, grip);
    if (grip.moved) redraw();
  });
  button.addEventListener("pointerup", (event) => {
    if (grip?.pointer === event.pointerId) finish(event, grip);
  });
  function cancel(event: PointerEvent) {
    if (grip?.pointer !== event.pointerId) return;
    trash.release(grip.pointer);
    lifted = undefined;
    grip = null;
    redraw();
  }
  button.addEventListener("pointercancel", cancel);
  button.addEventListener("lostpointercapture", cancel);
  button.addEventListener("click", (event) => {
    if (event.detail === 0 && grip === null) void roll();
  });
  host.append(button);

  return {
    original,
    get lifted() {
      return lifted;
    },
    measure() {
      if (host.clientWidth === 0 || host.clientHeight === 0) return;
      const view = screen();
      const outline = view.outline(lifted ?? original);
      const xs = outline.map(([x]) => x);
      const ys = outline.map(([, y]) => y);
      const left = Math.min(...xs);
      const top = Math.min(...ys);
      Object.assign(button.style, {
        clipPath: `polygon(${outline.map(([x, y]) => `${x - left}px ${y - top}px`).join(", ")})`,
        height: `${Math.max(...ys) - top}px`,
        left: `${left}px`,
        top: `${top}px`,
        width: `${Math.max(...xs) - left}px`,
        zIndex: grip === null ? "auto" : "1",
      });
    },
    remove() {
      removed = true;
      if (grip) trash.release(grip.pointer);
      grip = null;
      button.remove();
    },
  };
}
