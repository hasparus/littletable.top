/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw's public Shape API creates named encounter tokens. */
import { expect, test, type BrowserContext } from "@playwright/test";
import { createShapeId, toRichText } from "@tldraw/tlschema";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { trackerOrigin } from "../../src/owlbear-practice-source";
import { STANDALONE } from "../ports";
import { joinAs, openGallery, reachEditor, reviewShot } from "./helpers";

async function serveTracker(context: BrowserContext, folder: string) {
  await context.route(trackerOrigin + "/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!/^\/(?:[\w.-]+|assets\/[\w.-]+)?$/u.test(path)) return route.fulfill({ status: 404 });
    await route.fulfill({
      path: join(folder, "dist", path === "/" ? "index.html" : path),
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
}

test("the owner installs Owlbear Initiative Tracker and a second player advances the same encounter", async ({
  page,
  browser,
}, info) => {
  const folder = info.outputPath("publisher");
  mkdirSync(folder, { recursive: true });
  execFileSync("tar", ["-xzf", "e2e/fixtures/owlbear-initiative.tar.gz", "-C", folder, "dist"]);
  await serveTracker(page.context(), folder);
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill("Initiative GM");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  await reachEditor(page);
  const tokens = ["Ash", "Wren"].map((name, index) => ({
    id: createShapeId("initiative-" + name),
    type: "geo" as const,
    x: 540 + index * 155,
    y: 310 + index * 80,
    props: {
      geo: "ellipse" as const,
      fill: "semi" as const,
      color: index === 0 ? ("green" as const) : ("blue" as const),
      richText: toRichText(name),
    },
  }));
  await page.evaluate((tokens) => {
    globalThis.__editor.createShapes(tokens).select(...tokens.map((token) => token.id));
  }, tokens);
  await reviewShot(page, "owlbear-board-default");
  const ownerDrawer = await openGallery(page, "Gizmo marketplace");
  await ownerDrawer.getByText("Owlbear Initiative Tracker", { exact: true }).click();
  await reviewShot(page, "owlbear-board-review");
  await ownerDrawer.getByRole("button", { name: "Install for this board" }).click();
  const ownerFrame = page.frameLocator('iframe[title="Initiative Tracker"]');
  await ownerDrawer.getByRole("button", { name: "Add selected pieces" }).click();
  const ash = ownerFrame.getByRole("listitem").filter({ hasText: "Ash" });
  await ash.getByRole("textbox").fill("18");
  await reviewShot(page, "owlbear-board-owner");
  const player = await browser.newContext({
    extraHTTPHeaders: { "CF-Connecting-IP": "192.0.2.183" },
  });
  try {
    await serveTracker(player, folder);
    const guest = await player.newPage();
    await guest.goto(page.url());
    await joinAs(guest, "Iona");
    const open = async () => {
      const drawer = await openGallery(guest, "Gizmo marketplace");
      await drawer.getByText("Owlbear Initiative Tracker", { exact: true }).click();
      await drawer.getByRole("button", { name: "Open tracker" }).click();
      return guest.frameLocator('iframe[title="Initiative Tracker"]');
    };
    const guestFrame = await open();
    await expect(
      guestFrame.getByRole("listitem").filter({ hasText: "Ash" }).getByRole("textbox"),
    ).toHaveValue("18");
    await guestFrame.getByRole("button", { name: "next" }).click();
    await expect(ownerFrame.locator(".Mui-selected")).toHaveText(/Ash/u);
    await reviewShot(guest, "owlbear-board-player");
    await guest.reload();
    const rejoined = await open();
    await expect(rejoined.locator(".Mui-selected")).toHaveText(/Ash/u);
    await rejoined.getByRole("button", { name: "next" }).click();
    await expect(ownerFrame.locator(".Mui-selected")).toHaveText(/Wren/u);
    await ownerDrawer.getByRole("button", { name: "Uninstall" }).click();
    await expect(guest.locator('iframe[title="Initiative Tracker"]')).toHaveCount(0);
  } finally {
    await player.close();
  }
});
