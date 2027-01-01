import { expect, type Locator, type Page, test } from "@playwright/test";

import { boardAt, STANDALONE } from "../ports";
import { joinAs, signInAs } from "./helpers";

const ON_BOARD = boardAt(STANDALONE);

type Box = { height: number; width: number; x: number; y: number };

async function holdEditor(page: Page) {
  const editor = Promise.withResolvers<null>();
  // WARNING: Match the editor entry's Vite hash without intercepting board-thumbnail in account pages.
  await page.route(/\/assets\/board-[\w-]{8}\.js$/u, async (route) => {
    await editor.promise;
    await route.continue();
  });
  return () => editor.resolve(null);
}

// WARNING: The prerendered controls are inert, so no role finds them. Only their places can be compared.
const prerenderedPlaces = (page: Page) =>
  page.locator("[data-board-prerender]").evaluate((prerender) =>
    [...prerender.querySelectorAll("a, button")].flatMap((control) => {
      if (!control.checkVisibility({ visibilityProperty: true })) return [];
      const { height, width, x, y } = control.getBoundingClientRect();
      return [{ height, width, x, y }];
    }),
  );

async function placeOf(control: Locator) {
  await expect(control).toBeVisible();
  return (await control.boundingBox())!;
}

const button = (page: Page, name: RegExp | string) =>
  page.getByRole("button", { exact: true, name });

async function boardControls(page: Page, size: "desktop" | "phone" | "tablet") {
  // WARNING: tldraw fits as many tools as the toolbar's width allows, so the page must hide the same ones.
  const tools = await page.getByRole("toolbar", { name: "Tools" }).getByRole("button").all();
  expect(tools.length).toBeGreaterThan(4);
  return [
    ...tools,
    button(page, "Menu"),
    button(page, /^Undo/u),
    button(page, /^Redo/u),
    button(page, "Styles"),
    button(page, "Search"),
    button(page, "People"),
    button(page, "Dice"),
    button(page, "Chat"),
    ...(size === "phone"
      ? []
      : [
          button(page, /^Delete/u),
          button(page, /^Duplicate/u),
          button(page, "Actions"),
          button(page, /^Zoom/u),
        ]),
    ...(size === "desktop" ? [button(page, "Toggle minimap")] : []),
  ];
}

async function expectSamePlaces(prerendered: Box[], live: Locator[]) {
  const places = await Promise.all(live.map(placeOf));
  const byPlace = (a: Box, b: Box) => a.y - b.y || a.x - b.x;
  expect(places.toSorted(byPlace)).toEqual(prerendered.toSorted(byPlace));
}

for (const [size, viewport] of [
  ["phone", { height: 844, width: 390 }],
  ["tablet", { height: 800, width: 700 }],
  ["desktop", { height: 800, width: 1280 }],
] as const) {
  test(`the public board's interface is in place before the editor loads on a ${size}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const releaseEditor = await holdEditor(page);
    await page.goto(STANDALONE);
    const github = page.getByRole("link", { name: "Source code on GitHub" });
    const signIn = page
      .locator("[data-public-board-controls]")
      .getByRole("link", { name: "Sign in" });
    await expect(github).toBeVisible();
    await expect(signIn).toHaveAttribute("href", "/auth/sign-in?return=/boards");
    await expect(page.getByRole("button", { name: "Dice" })).toHaveCount(0);
    const prerendered = await prerenderedPlaces(page);

    releaseEditor();
    await expect(button(page, "Dice")).toBeVisible();
    await expect(page.locator("[data-board-prerender]")).toHaveCount(0);
    await expectSamePlaces(prerendered, [...(await boardControls(page, size)), github, signIn]);
  });
}

test("the prerendered interface stays on screen on iOS while the board connects", async ({
  page,
}) => {
  await page.setViewportSize({ height: 844, width: 390 });
  // WARNING: No browser here supports -webkit-touch-callout, so turn on the stylesheet's iOS-only rules.
  let iosRules = 0;
  await page.route(/\/assets\/[^/]+\.css$/u, async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    const body = css.replaceAll(/\(-webkit-touch-callout:\s*none\)/gu, () => {
      iosRules += 1;
      return "(display: block)";
    });
    await route.fulfill({ body, response });
  });
  // WARNING: The board's socket opens but never answers, or the editor would leave its loading screen.
  await page.routeWebSocket(/\/connect\?/u, (socket) => socket.onMessage(() => null));
  const releaseEditor = await holdEditor(page);
  await page.goto(STANDALONE, { waitUntil: "load" });
  expect(iosRules).toBeGreaterThan(0);
  // WARNING: The prerender takes no pointer events, so only pixels show what covers it. A flat patch of the chosen tool avoids antialiasing.
  const tool = await placeOf(
    page.locator('[data-board-prerender] [aria-pressed="true"]').filter({ visible: true }),
  );
  const patch = { height: 4, width: 4, x: Math.round(tool.x + 8), y: Math.round(tool.y + 12) };
  const prerendered = await page.screenshot({ clip: patch });

  releaseEditor();
  await expect(button(page, "Chat")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Opening the board" })).toBeVisible();
  expect((await page.screenshot({ clip: patch })).equals(prerendered)).toBe(true);
});

test("a visitor can use the landing introduction to sign in before the editor loads", async ({
  page,
}) => {
  await holdEditor(page);
  await page.goto(STANDALONE);
  const intro = page.locator("[data-landing-preview]");
  await expect(intro.locator("footer")).toContainText("Sign in to create your own boards.");
  await intro.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Early member");
  await page.waitForURL(`${STANDALONE}/boards`);

  await page.goto(STANDALONE);
  await page.getByRole("link", { name: "My boards" }).click();
  await expect(page).toHaveURL(`${STANDALONE}/boards`);
});

test("the prerendered interface uses dark mode before JavaScript runs", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark", javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(STANDALONE);
    const signIn = page
      .locator("[data-public-board-controls]")
      .getByRole("link", { name: "Sign in" });
    await expect(signIn).toHaveCSS("background-color", "rgb(23, 23, 23)");
    await expect(signIn).toHaveCSS("color", "rgb(250, 250, 250)");
  } finally {
    await context.close();
  }
});

test("a private board opens with its interface in place, but a failure or a new guest's name form replaces it", async ({
  browser,
  page,
}) => {
  await page.goto(`${STANDALONE}/boards`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Prerender owner");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(ON_BOARD);
  await expect(button(page, "Dice")).toBeVisible();
  const board = page.url();

  const releaseEditor = await holdEditor(page);
  await page.reload();
  await expect(page.locator("[data-board-prerender]")).toBeVisible();
  const prerendered = await prerenderedPlaces(page);
  releaseEditor();
  await expect(button(page, "Dice")).toBeVisible();
  await expect(page.locator("[data-board-prerender]")).toHaveCount(0);
  // WARNING: Only the owner has a secret layer, which the page cannot know: its button joins the row's free end.
  await expectSamePlaces(prerendered, [
    ...(await boardControls(page, "desktop")),
    button(page, "Page 1"),
    button(page, "Share"),
  ]);

  await page.route("**/api/b/*/bootstrap", (route) => route.fulfill({ status: 500 }));
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText(
    "The board server is unavailable. Try again in a moment.",
  );
  await expect(page.locator("[data-board-prerender]")).toHaveCount(0);

  const guest = await browser.newContext();
  try {
    const visit = await guest.newPage();
    const response = await visit.goto(board);
    expect(await response?.text()).not.toContain("data-board-prerender");
    await joinAs(visit, "Late guest");
    await holdEditor(visit);
    await visit.reload();
    await expect(visit.locator("[data-board-prerender]")).toBeVisible();
  } finally {
    await guest.close();
  }
});
