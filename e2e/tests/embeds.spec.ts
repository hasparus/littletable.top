import { expect, type Page, test } from "@playwright/test";

import { boardAt, PORTS, STANDALONE } from "../ports";
import { collectCspViolations, expectNoCspViolations } from "./helpers";
import { loadedImages, uploadImage } from "./tldr";

const ON_BOARD = boardAt(STANDALONE);
// WARNING: A browser counts ports of one host as one site, and sends that site's cookies. Tests reach the board at localhost, so the fake host at 127.0.0.1 is the other site.
const framing = (address: string) =>
  `http://127.0.0.1:${PORTS.host}/framing?page=${encodeURIComponent(address)}`;

async function newBoard(page: Page, owner: string) {
  await collectCspViolations(page);
  await page.goto(`${STANDALONE}/boards`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill(owner);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(ON_BOARD);
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  return page.url();
}

async function pasteLink(page: Page, link: string) {
  await page.getByTestId("canvas").focus();
  // WARNING: Headless Chromium does not paste from its clipboard on Ctrl+V. Dispatch the paste event with the link.
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
  }, link);
}

for (const { link, name, player } of [
  {
    link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    name: "YouTube",
    player: "https://www.youtube.com/embed/dQw4w9WgXcQ",
  },
  {
    link: "https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUv/Dungeon-map",
    name: "Figma",
    player: "https://www.figma.com/embed?embed_host=share&url=",
  },
]) {
  test(`a pasted ${name} link shows its player on the board`, async ({ page }) => {
    await newBoard(page, `${name} owner`);
    await page.route(`${new URL(player).origin}/**`, (route) =>
      route.fulfill({ body: `<h1>${name} player</h1>`, contentType: "text/html" }),
    );

    await pasteLink(page, link);

    const frame = page.frameLocator(`iframe[src^="${player}"]`);
    await expect(frame.getByRole("heading", { name: `${name} player` })).toBeVisible();
    await expectNoCspViolations(page);
  });
}

test("a link to any other site stays a plain bookmark", async ({ page }) => {
  await newBoard(page, "Bookmark owner");

  await pasteLink(page, "https://codepen.io/team/codepen/pen/PNaGbb");

  await expect(page.getByRole("link", { exact: true, name: "codepen.io" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("another site shows a board in a frame, and a guest there sees its images", async ({
  browser,
  page,
}) => {
  const board = await newBoard(page, "Framed owner");
  await uploadImage(page, "map.png");
  await expect.poll(() => loadedImages(page)).toHaveLength(1);

  const context = await browser.newContext();
  try {
    const outside = await context.newPage();
    await outside.goto(framing(board));
    const framed = outside.frameLocator('iframe[title="Framed page"]');

    await framed.getByLabel("Your name").fill("Framed guest");
    await framed.getByRole("button", { name: "Join the board" }).click();
    await expect(framed.getByRole("toolbar", { name: "Tools" })).toBeVisible();
    await expect.poll(() => loadedImages(framed)).toHaveLength(1);

    const leaving = context.waitForEvent("page");
    await framed.getByRole("button", { exact: true, name: "Menu" }).click();
    await framed.getByRole("menuitem", { name: /^Back to/u }).click();
    await expect(await leaving).toHaveURL(`${STANDALONE}/`);
    await expect(outside.getByRole("heading", { name: "Another site" })).toBeVisible();
  } finally {
    await context.close();
  }
});
