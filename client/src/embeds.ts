import { DEFAULT_EMBED_DEFINITIONS } from "tldraw";

// WARNING: The Content-Security-Policy allows frames only from these sites (EMBED_FRAMES in src/site.ts). Add a site there before adding its embed here.
export const EMBEDS = DEFAULT_EMBED_DEFINITIONS.filter(
  (embed) => embed.type === "youtube" || embed.type === "figma",
);
