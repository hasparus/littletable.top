import { DEFAULT_THEME, DefaultColorStyle, type Editor, getColorValue } from "tldraw";

import type { Rgb } from "./dice-renderer";

export function diceColor(editor: Editor | null) {
  if (editor === null) return brandDiceColor();
  const pen = editor.getStyleForNextShape(DefaultColorStyle);
  if (["black", "white", "ink-black", "ink-white"].includes(pen)) return brandDiceColor();
  return getColorValue(editor.getCurrentTheme().colors.light, pen, "solid");
}

export function brandDiceColor() {
  const brand = getComputedStyle(document.documentElement)
    .getPropertyValue("--brand-primary")
    .trim();
  if (/^#[0-9a-f]{3}$/iu.test(brand)) return brand.replaceAll(/[0-9a-f]/giu, "$&$&");
  return /^#[0-9a-f]{6}$/iu.test(brand) ? brand : "#f85a3c";
}

const neutralStrokes = new Set(
  Object.values(DEFAULT_THEME.colors).flatMap((palette) =>
    [palette.black.solid, palette.white.solid].map((color) => color.toLowerCase()),
  ),
);

export function savedDiceColor(color?: string) {
  return color === undefined || neutralStrokes.has(color.toLowerCase()) ? brandDiceColor() : color;
}

export function diceRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255] satisfies Rgb;
}
