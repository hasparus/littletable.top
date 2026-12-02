/** How thrown dice appear: they grow from a smaller size, overshoot a little and come into focus. */
export const POP_IN = {
  /** Blur in CSS pixels at the first frame. */
  blur: 1.5,
  /** Size at the first frame, as a share of the full size. */
  from: 0.6,
  /** Duration in milliseconds. */
  ms: 280,
  /** How far past full size the dice grow. 0 grows without overshoot. */
  overshoot: 1.5,
};

/** Returns the dice's size factor and blur at a time since they first appeared. */
export function popIn(elapsed: number, { blur, from, ms, overshoot } = POP_IN) {
  const t = Math.min(Math.max(elapsed / ms, 0), 1);
  const rest = t - 1;
  const eased = 1 + (overshoot + 1) * rest * rest * rest + overshoot * rest * rest;
  return { blur: blur * rest * rest, scale: 1 - (1 - from) * (1 - eased) };
}
