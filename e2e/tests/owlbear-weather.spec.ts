import { expect, test, type Page } from "@playwright/test";

import { STANDALONE } from "../ports";
import { joinAs, openGallery, reachEditor, signInAs } from "./helpers";

const origin = "https://weather.owlbear.rodeo";
async function serveWeather(page: Page) {
  await page.route(origin + "/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path !== "/manifest.json" && path !== "/background.html") return route.abort();
    return route.fulfill({
      path: "e2e/fixtures/owlbear-weather" + path,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
}

async function expectScreenEffect(page: Page) {
  const canvas = page.locator("canvas[data-owlbear-effects]");
  await expect
    .poll(() =>
      canvas.evaluate((layer) => {
        if (!(layer instanceof HTMLCanvasElement)) return [];
        const sample = document.createElement("canvas");
        sample.width = 4;
        sample.height = 1;
        const ctx = sample.getContext("2d")!;
        ctx.drawImage(layer, 0, 0, 4, 1);
        return [0, 3].map((x) => [...ctx.getImageData(x, 0, 1, 1).data]);
      }),
    )
    .toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
}

test("Weather fills an empty page for both seats without granting piece access", async ({
  page,
  browser,
}) => {
  await serveWeather(page);
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Weather GM");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByTestId("canvas").first()).toBeVisible();
  await reachEditor(page);
  const market = await openGallery(page, "Gizmo marketplace");
  await market
    .getByRole("textbox", { name: /Install from a link/ })
    .fill(origin + "/manifest.json");
  await market.getByRole("button", { name: "Review", exact: true }).click();
  await market.getByRole("checkbox", { name: "Run in the background" }).check();
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "Gizmo gallery" });
  await gallery.getByText("Weather", { exact: true }).click();
  await expect(gallery.getByRole("button", { name: "Entire page", pressed: true })).toBeVisible();
  await gallery.getByRole("button", { name: "Add Weather" }).click();
  await expectScreenEffect(page);
  expect(
    await page.evaluate(() => {
      const editor = globalThis.__editor;
      editor.setCamera({ x: 900, y: 240, z: 2 });
      return editor.getCurrentPageShapes().length;
    }),
  ).toBe(0);
  await page.setViewportSize({ width: 900, height: 600 });
  await expect
    .poll(() =>
      page
        .locator("canvas[data-owlbear-effects]")
        .evaluate(
          (layer) =>
            layer instanceof HTMLCanvasElement && Math.round((layer.width / layer.height) * 10),
        ),
    )
    .toBe(15);
  await expectScreenEffect(page);
  const guest = await browser.newContext({
    extraHTTPHeaders: { "CF-Connecting-IP": "192.0.2.190" },
  });
  try {
    const player = await guest.newPage();
    await serveWeather(player);
    await player.goto(page.url());
    await joinAs(player, "Player");
    await expectScreenEffect(player);
    await page.evaluate(() => {
      const editor = globalThis.__editor;
      editor.createPage({ name: "Indoors" });
      editor.setCurrentPage(editor.getPages().find((p) => p.name === "Indoors")!.id);
    });
    await expect(page.locator("canvas[data-owlbear-effects]")).toHaveCount(0);
    await page.evaluate(() => {
      const editor = globalThis.__editor;
      editor.setCurrentPage(editor.getPages().find((p) => p.name !== "Indoors")!.id);
    });
    await expectScreenEffect(page);
  } finally {
    await guest.close();
  }
  await gallery.getByRole("button", { name: "Selected map" }).click();
  await gallery.getByRole("button", { name: "Allow map access" }).click();
  await expect(gallery.getByText(/Add an image/)).toBeVisible();
  await expectScreenEffect(page);
});
