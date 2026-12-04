import type { MetadataRoute } from "next";

import { THEME_COLOR } from "../client/settings";
import { settings } from "../next/settings";

export default function manifest() {
  return {
    background_color: THEME_COLOR,
    description: settings.description,
    display: "standalone",
    icons: [
      { purpose: "any", sizes: "192x192", src: "/icon-192.png", type: "image/png" },
      { purpose: "any", sizes: "512x512", src: "/icon-512.png", type: "image/png" },
      { purpose: "any", sizes: "1024x1024", src: "/icon-1024.png", type: "image/png" },
      { purpose: "maskable", sizes: "512x512", src: "/icon-maskable-512.png", type: "image/png" },
    ],
    lang: settings.language,
    name: settings.name,
    scope: "/",
    short_name: settings.shortName,
    theme_color: THEME_COLOR,
  } satisfies MetadataRoute.Manifest;
}
