import { DefaultColorStyle, type Editor, getColorValue } from "tldraw";

import type { Look, Rgb } from "./dice-renderer";

export function diceColor(editor: Editor | null) {
  if (editor === null) return;
  const colors = editor.getCurrentTheme().colors[editor.getColorMode()];
  return getColorValue(colors, editor.getStyleForNextShape(DefaultColorStyle), "solid");
}

/** Older rolls have no pen color and use the deployment's brand color. */
export function brandDiceColor() {
  const brand = getComputedStyle(document.documentElement)
    .getPropertyValue("--brand-primary")
    .trim();
  if (/^#[0-9a-f]{3}$/iu.test(brand)) return brand.replaceAll(/[0-9a-f]/giu, "$&$&");
  return /^#[0-9a-f]{6}$/iu.test(brand) ? brand : "#2f6fdf";
}

function rgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255] satisfies Rgb;
}

const linear = (channel: number) =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

export function numeralColor(color: string) {
  const [r, g, b] = rgb(color);
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

export function diceLook(color: string) {
  return { body: rgb(color), ink: rgb(numeralColor(color)) } satisfies Look;
}
