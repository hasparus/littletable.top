import { describe, expect, it } from "vitest";

import { POP_IN, popIn } from "../client/src/dice-pop";

const times = Array.from({ length: 121 }, (_, i) => (i / 100) * POP_IN.ms);

describe("dice popping in", () => {
  it("starts smaller and blurred", () => {
    const { blur, scale } = popIn(0);
    expect(blur).toBe(POP_IN.blur);
    expect(scale).toBeCloseTo(POP_IN.from, 12);
  });

  it("grows a little past full size, then rests at full size and in focus", () => {
    const scales = times.map((time) => popIn(time).scale);
    expect(Math.max(...scales)).toBeGreaterThan(1);
    expect(Math.max(...scales)).toBeLessThan(1.1);
    for (const time of [POP_IN.ms, POP_IN.ms * 1.2, 60_000]) {
      expect(popIn(time)).toEqual({ blur: 0, scale: 1 });
    }
  });

  it("only comes into focus, never goes out of it", () => {
    const blurs = times.map((time) => popIn(time).blur);
    for (const [index, blur] of blurs.slice(1).entries()) {
      expect(blur).toBeLessThanOrEqual(blurs[index]!);
    }
  });

  it("grows steadily to full size without overshoot", () => {
    const settings = { ...POP_IN, from: 0.73, overshoot: 0 };
    const scales = times.map((time) => popIn(time, settings).scale);
    for (const [index, scale] of scales.slice(1).entries()) {
      expect(scale).toBeGreaterThanOrEqual(scales[index]!);
      expect(scale).toBeLessThanOrEqual(1);
    }
    expect(scales.at(-1)).toBe(1);
  });
});
