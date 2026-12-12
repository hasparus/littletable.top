import { expect, type Locator, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import { joinAs, onBoard, putNote } from "./helpers";

const zoomButton = (page: Page) => page.getByTestId("minimap.zoom-menu-button");

async function placeOf(note: Locator) {
  await expect(note).toBeVisible();
  const { x, y } = (await note.boundingBox())!;
  return { x: Math.round(x), y: Math.round(y) };
}

async function zoomIn(page: Page) {
  await zoomButton(page).click();
  await page.getByRole("menuitem", { name: "Zoom in" }).click();
}

test("a board reopens where this browser last looked, for a member and a guest, and a new visitor starts at the default view", async ({
  browser,
  page,
}) => {
  const text = "Camp";
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await expect(zoomButton(page)).toHaveText("100%");
  const hand = page.getByRole("button", { name: /^Hand\b/u });
  await expect(hand).toHaveAttribute("aria-pressed", "true");
  await putNote(page, { at: { x: 320, y: 260 }, text });
  const note = onBoard(page, text);
  const before = await placeOf(note);

  await hand.click();
  await page.mouse.move(650, 350);
  await page.mouse.down();
  await page.mouse.move(850, 450, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await placeOf(note)).x).toBeGreaterThan(before.x + 150);
  await zoomIn(page);
  await expect(zoomButton(page)).toHaveText("200%");
  const moved = await placeOf(note);
  expect(moved).not.toEqual(before);

  await page.reload();
  await expect(zoomButton(page)).toHaveText("200%");
  await expect.poll(() => placeOf(note)).toEqual(moved);

  const guest = await browser.newPage();
  try {
    await guest.goto(page.url());
    await joinAs(guest, "Bea");
    await expect(zoomButton(guest)).toHaveText("100%");
    await zoomIn(guest);
    await expect(zoomButton(guest)).toHaveText("200%");
    await guest.reload();
    await expect(zoomButton(guest)).toHaveText("200%");
  } finally {
    await guest.close();
  }
});
