import { DEFAULT_THEME, DefaultColorStyle, type TLUiOverrides } from "tldraw";

const fixedInks = {
  "ink-black": {
    ...DEFAULT_THEME.colors.light.black,
    solid: "#000000",
    fill: "#000000",
    highlightSrgb: "#000000",
    highlightP3: "#000000",
    noteFill: "#000000",
    noteText: "#ffffff",
  },
  "ink-white": DEFAULT_THEME.colors.light.white,
};

export const boardThemes = {
  default: {
    ...DEFAULT_THEME,
    colors: {
      light: { ...DEFAULT_THEME.colors.light, ...fixedInks },
      dark: { ...DEFAULT_THEME.colors.dark, ...fixedInks },
    },
  },
};

export function orderInkSwatches() {
  const colors = DefaultColorStyle.values;
  const ordered = new Set<(typeof colors)[number]>(["black", "ink-black", "ink-white", ...colors]);
  colors.splice(0, colors.length, ...ordered);
}

export const inkOverrides: TLUiOverrides = {
  translations: {
    en: {
      "color-style.black": "Neutral (follows theme)",
      "color-style.ink-black": "Black",
      "color-style.ink-white": "White",
    },
    pl: {
      "color-style.black": "Neutralny (zgodny z motywem)",
      "color-style.ink-black": "Czarny",
      "color-style.ink-white": "Biały",
    },
  },
};
