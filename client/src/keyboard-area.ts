import { type CSSProperties, useEffect, useState } from "react";

// WARNING: Small visual viewport changes can be browser chrome rather than an on-screen keyboard.
const KEYBOARD_MIN_PX = 120;
const GAP_PX = 8;

/** The space above the on-screen keyboard that a sheet may fill. */
export type KeyboardArea = { bottom: number; height: number };

/** Inline style for a sheet, with the custom properties the board's CSS reads. */
export type SheetStyle = CSSProperties & Partial<Record<`--${"chat" | "sheet"}-${string}`, string>>;

/** A length in CSS pixels, or `undefined` to leave the property unset. */
export const pixels = (value: number | undefined) =>
  value === undefined ? undefined : `${value}px`;

/** Places a sheet above the keyboard while one is open. */
export const keyboardStyle = (area: KeyboardArea | undefined) =>
  ({
    "--sheet-keyboard-bottom": pixels(area?.bottom),
    "--sheet-keyboard-height": pixels(area?.height),
    maxHeight: pixels(area?.height),
  }) satisfies SheetStyle;

// WARNING: The on-screen keyboard can cover the layout viewport without resizing it. Position the sheet using the visual viewport.
export function useAboveKeyboard(gap = GAP_PX) {
  const [area, setArea] = useState<KeyboardArea>();
  useEffect(() => {
    const viewport = globalThis.visualViewport;
    if (viewport === null || viewport === undefined) return;
    const measure = () => {
      const covered = globalThis.innerHeight - viewport.height;
      setArea(
        covered < KEYBOARD_MIN_PX || viewport.scale !== 1
          ? undefined
          : {
              bottom: Math.max(0, covered - viewport.offsetTop) + gap,
              height: viewport.height - 2 * gap,
            },
      );
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, [gap]);
  return area;
}
