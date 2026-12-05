import { expect, test } from "@playwright/test";

import { HOST } from "../ports";

test("The command palette opens from the keyboard and switches tools", async ({ page }) => {
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  const draw = page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: /^Draw/u });
  await expect(draw).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Draw");
  await expect(palette.getByRole("option", { name: /^Draw/u }).first()).toBeVisible();
  await page.keyboard.press("Enter");

  await expect(palette).toBeHidden();
  await expect(draw).toHaveAttribute("aria-pressed", "true");
});
