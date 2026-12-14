import { expect, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import { joinAs, openRollLog, openSheet } from "./helpers";

const resting = (page: Page) => page.getByRole("button", { name: "Roll d6 again", exact: true });

async function rollDie(page: Page) {
  await page.goto(HOST + "/sign-in?name=Ada");
  await page.getByRole("button", { name: "New board" }).click();
  const dice = await openSheet(page, "Dice");
  await dice.getByRole("button", { name: "Add d6", exact: true }).click();
  await dice.getByRole("button", { name: "Roll d6", exact: true }).click();
  await expect(resting(page)).toBeVisible();
}

async function flick(page: Page) {
  const original = (await resting(page).boundingBox())!;
  const x = original.x + original.width / 2;
  const y = original.y + original.height / 2;
  const direction = x < page.viewportSize()!.width / 2 ? 1 : -1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const zone = (await page.getByText("Drop to remove", { exact: true }).boundingBox())!;
  await page.mouse.move(x + direction * 80, Math.max(y, zone.y + zone.height + 20), { steps: 4 });
  const request = page.waitForRequest("**/roll");
  await page.mouse.up();
  await request;
  await expect(resting(page)).toHaveCount(0);
  return original;
}

test("a flick moves before confirmation and a refused toss returns the same die", async ({
  page,
}) => {
  await rollDie(page);
  const die = resting(page);
  const release = Promise.withResolvers<null>();
  await page.route("**/roll", async (route) => {
    await release.promise;
    await route.fulfill({ status: 409 });
  });
  const original = await flick(page);
  try {
    const canvas = page.locator("[data-dice-tier] canvas");
    const inFlight = await canvas.screenshot();
    await expect.poll(async () => (await canvas.screenshot()).equals(inFlight)).toBe(false);
  } finally {
    release.resolve(null);
  }
  await expect(die).toBeEnabled();
  await expect.poll(() => die.boundingBox()).toEqual(original);
  const log = await openRollLog(await openSheet(page, "Dice"));
  await expect(log.getByRole("listitem")).toHaveCount(1);
});

test("an earlier pickup by another player supersedes an unconfirmed flick", async ({
  page,
  browser,
}) => {
  await rollDie(page);
  const guest = await browser.newPage();
  const release = Promise.withResolvers<null>();
  try {
    await guest.goto(page.url());
    await joinAs(guest, "Bea");
    await expect(resting(guest)).toBeVisible();
    await page.route("**/roll", async (route) => {
      await release.promise;
      await route.continue();
    });
    await flick(page);
    await resting(guest).press("Enter");
    await expect(page.locator("[data-dice-toast]").filter({ hasText: "Bea" })).toBeVisible();
    const response = page.waitForResponse("**/roll");
    release.resolve(null);
    expect((await response).status()).toBe(409);
    await expect(resting(guest)).toBeVisible();
    const position = await resting(guest).boundingBox();
    await expect.poll(() => resting(page).boundingBox()).toEqual(position);
    const log = await openRollLog(await openSheet(page, "Dice"));
    await expect(log.getByRole("listitem")).toHaveCount(2);
  } finally {
    release.resolve(null);
    await guest.close();
  }
});
