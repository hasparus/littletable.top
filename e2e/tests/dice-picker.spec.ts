import { expect, test } from "@playwright/test";

import { HOST } from "../ports";
import { openSheet } from "./helpers";

test("dice buttons and typed notation edit the same roll", async ({ page }) => {
  await page.goto(HOST + "/sign-in?name=Ada");
  await page.getByRole("button", { name: "New board" }).click();
  const sheet = await openSheet(page, "Dice");
  const field = sheet.getByRole("textbox", { name: "Dice notation" });
  const add = sheet.getByRole("button", { name: "Add d6", exact: true });
  const remove = sheet.getByRole("button", { name: "Remove d6", exact: true });

  await add.click();
  await add.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("2d6");
  await page.keyboard.type(" + 2");
  await expect(field).toHaveValue("2d6 + 2");
  await expect(remove).toHaveCount(2);
  await add.click();
  await expect(field).toHaveValue("3d6 + 2");
  await remove.first().click();
  await expect(field).toHaveValue("2d6 + 2");

  await field.fill("");
  await expect(remove).toHaveCount(0);
  await field.fill("2d6");
  await expect(remove).toHaveCount(2);
  await field.fill("20d6");
  await expect(add).toBeDisabled();
  await sheet.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(field).toHaveValue("");
  await expect(remove).toHaveCount(0);
  await field.fill("2d6 + 2");
  const request = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/roll"));
  await field.press("Enter");
  expect((await request).postDataJSON()).toMatchObject({ expression: "2d6 + 2" });
});

test.describe("touch roller", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test("tapping a die puts the caret after the whole expression", async ({ page }) => {
    await page.goto(HOST + "/sign-in?name=Ada");
    await page.getByRole("button", { name: "New board" }).tap();
    const sheet = await openSheet(page, "Dice");
    const field = sheet.getByRole("textbox", { name: "Dice notation" });
    await field.fill("2d6 + 2");
    await field.press("Home");
    await sheet.getByRole("button", { name: "Add d8", exact: true }).tap();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("2d6 + d8 + 2");
    await page.keyboard.type("0");
    await expect(field).toHaveValue("2d6 + d8 + 20");
  });
});
