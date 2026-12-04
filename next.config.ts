import type { NextConfig } from "next";

import { settingsFromEnv } from "./client/settings-env";

const config: NextConfig = {
  compiler: { define: { __TABLETOP_SETTINGS__: JSON.stringify(settingsFromEnv()) } },
  poweredByHeader: false,
  reactCompiler: true,
  turbopack: {
    resolveAlias: {
      "@tldraw/assets/imports.vite": "./next/generated/tldraw-assets.ts",
      "virtual:text-engine-files": "./next/generated/text-engine-files.ts",
    },
  },
  typescript: { ignoreBuildErrors: true, tsconfigPath: "next/tsconfig.json" },
};

export default config;
