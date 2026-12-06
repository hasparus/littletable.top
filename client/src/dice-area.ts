import { MAX_TRAY_ASPECT, MIN_TRAY_ASPECT } from "../../src/limits";

/** Places the dice between the top bar and the bottom toolbar. */
export const DICE_AREA_CLASS =
  "pointer-events-none fixed inset-x-0 top-14 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10";

/** Measures this screen's dice area so other people see the tray shaped as the thrower does. */
export function diceAreaAspect() {
  const probe = document.createElement("div");
  probe.className = DICE_AREA_CLASS;
  probe.style.visibility = "hidden";
  document.body.append(probe);
  const { height, width } = probe.getBoundingClientRect();
  probe.remove();
  if (width <= 0 || height <= 0) return;
  const aspect = Math.round((width / height) * 100) / 100;
  return Math.min(Math.max(aspect, MIN_TRAY_ASPECT), MAX_TRAY_ASPECT);
}
