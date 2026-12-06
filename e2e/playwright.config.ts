import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

import { HOST, HOSTED, PORTS, STANDALONE, WORKOS } from "./ports";

const root = fileURLToPath(new URL("..", import.meta.url));
const isCI = process.env.CI !== undefined;

// WARNING: Playwright does not inherit the shell’s HTTPS proxy. Bypass it for the local test servers.
const proxyServer = process.env.HTTPS_PROXY ?? process.env.https_proxy;

const env = { ...process.env, WRANGLER_SEND_METRICS: "false" } as Record<string, string>;

// WARNING: The Worker limits board passes per visitor address, and every local browser has the same one. Each test worker is its own visitor, or a busy shard uses up the limit.
const visitor = `192.0.2.${1 + (Number(process.env.TEST_WORKER_INDEX ?? 0) % 250)}`;

const tabletop = (mode: string, port: number, extra: string, setUp: string[] = []) =>
  [
    `rm -rf .wrangler/e2e-${mode} dist-e2e/${mode}`,
    `vite build --logLevel warn --outDir "$PWD/dist-e2e/${mode}"`,
    ...setUp,
    `exec wrangler dev --port ${port} --persist-to .wrangler/e2e-${mode} ${extra}`,
  ].join(" && ");

// WARNING: In multi-Worker dev mode Wrangler applies CLI asset and variable overrides to the first config, which is the proxy.
const HOSTED_CONFIG = "wrangler.e2e.json";
const writeHostedConfig = `node -e 'const fs = require("fs"); const c = JSON.parse(fs.readFileSync("wrangler.json", "utf8")); c.assets.directory = "./dist-e2e/hosted"; c.vars.HOST_ORIGIN = "${HOST}"; fs.writeFileSync("${HOSTED_CONFIG}", JSON.stringify(c, null, 2));'`;

export default defineConfig({
  expect: { timeout: 10_000 },
  forbidOnly: isCI,
  fullyParallel: isCI,
  outputDir: "test-results",
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      grep: /found by others|a thumbnail shows a remote drawing/u,
      name: "webkit",
      testMatch: /(?:image-text|thumbnails)\.spec\.ts/u,
      use: { ...devices["Desktop Safari"] },
    },
  ],
  reporter: isCI ? [["github"], ["line"]] : [["line"]],
  retries: isCI ? 1 : 0,
  testDir: "./tests",
  timeout: 120_000,
  use: {
    extraHTTPHeaders: { "CF-Connecting-IP": visitor },
    // WARNING: Chromium’s sandbox requires user namespaces that some CI containers disable.
    launchOptions: { chromiumSandbox: false },
    trace: "retain-on-failure",
    ...(proxyServer === undefined
      ? {}
      : { proxy: { bypass: "localhost,127.0.0.1", server: proxyServer } }),
  },
  webServer: [
    {
      command: "node e2e/fake-host.ts",
      cwd: root,
      env: { ...env, FAKE_HOST_PORT: String(PORTS.host), TABLETOP_ORIGIN: HOSTED },
      reuseExistingServer: !isCI,
      url: `${HOST}/`,
    },
    {
      command: tabletop(
        "hosted",
        PORTS.hosted,
        `-c wrangler.dev.json -c ${HOSTED_CONFIG} -c wrangler.mcp.json`,
        [writeHostedConfig],
      ),
      cwd: root,
      env: { ...env, TABLETOP_HOST_ORIGIN: HOST },
      reuseExistingServer: !isCI,
      timeout: 120_000,
      // WARNING: The readiness URL is unauthenticated. Playwright accepts its 403 response as ready.
      url: `${HOSTED}/rooms/e2e/rolls`,
    },
    {
      command: "node e2e/fake-workos.ts",
      cwd: root,
      env: { ...env, FAKE_WORKOS_PORT: String(PORTS.workos) },
      reuseExistingServer: !isCI,
      url: `${WORKOS}/user_management/authorize?client_id=client_fake`,
    },
    {
      command: tabletop(
        "standalone",
        PORTS.standalone,
        `e2e/gizmo-worker.mjs --assets dist-e2e/standalone --env-file e2e/standalone.env --var WORKOS_API_BASE:${WORKOS} --var MCP_RESOURCE:https://mcp.example.test/mcp`,
        [
          "wrangler d1 migrations apply DB --local --persist-to .wrangler/e2e-standalone",
          "wrangler d1 execute DB --local --persist-to .wrangler/e2e-standalone --file e2e/fixtures/assistant-client.sql",
        ],
      ),
      cwd: root,
      env: { ...env, TABLETOP_MODE: "standalone" },
      reuseExistingServer: !isCI,
      timeout: 120_000,
      url: `${STANDALONE}/api/me`,
    },
  ],
  workers: 1,
});
