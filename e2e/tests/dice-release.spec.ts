import { expect, test } from "@playwright/test";

import { HOST } from "../ports";
import { openRollLog, openSheet } from "./helpers";

test("a flick moves before confirmation and a refused toss returns the same die", async ({
  page,
}) => {
  await page.goto(HOST + "/sign-in?name=Ada");
  await page.getByRole("button", { name: "New board" }).click();
  const dice = await openSheet(page, "Dice");
  await dice.getByRole("button", { name: "Add d6", exact: true }).click();
  await dice.getByRole("button", { name: "Roll d6", exact: true }).click();
  const die = page.getByRole("button", { name: "Roll d6 again", exact: true });
  await expect(die).toBeVisible();
  const original = (await die.boundingBox())!;
  const x = original.x + original.width / 2;
  const y = original.y + original.height / 2;
  const direction = x < page.viewportSize()!.width / 2 ? 1 : -1;
  const release = Promise.withResolvers<null>();
  await page.route("**/roll", async (route) => {
    await release.promise;
    await route.fulfill({ status: 409 });
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + direction * 80, y, { steps: 4 });
  const held = (await die.boundingBox())!;
  const request = page.waitForRequest("**/roll");
  await page.mouse.up();
  try {
    await request;
    await expect(die).toBeDisabled();
    await expect.poll(() => die.boundingBox()).not.toEqual(held);
  } finally {
    release.resolve(null);
  }
  await expect(die).toBeEnabled();
  await expect.poll(() => die.boundingBox()).toEqual(original);
  const log = await openRollLog(await openSheet(page, "Dice"));
  await expect(log.getByRole("listitem")).toHaveCount(1);
});
