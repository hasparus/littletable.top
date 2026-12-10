import { expect, test } from "@playwright/test";

import { HOST } from "../ports";
import { joinAs, reviewShot } from "./helpers";
import { uploadImage, zoomToFit } from "./tldr";

test("fixed inks stay black and white on an image while neutral follows the board theme", async ({
  browser,
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await uploadImage(page, "text/sheet_pl_scan.jpg");
  const image = page.getByTestId("canvas").locator('[data-shape-type="image"]:has(img.tl-image)');
  await expect(image).toBeVisible();
  await zoomToFit(page);
  const draw = page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: /^Draw/u });
  await draw.click();
  const styles = page.getByRole("button", { exact: true, name: "Styles" });
  const bounds = (await image.boundingBox())!;
  const strokePaths = '.tl-shape[data-shape-type="draw"] path';
  const strokes = page.locator(strokePaths);
  for (const [index, color] of ["Neutral (follows theme)", "Black", "White"].entries()) {
    await styles.click();
    await page.getByRole("radio", { name: `Color — ${color}` }).click();
    await styles.click();
    const x = bounds.x + bounds.width * 0.4;
    const y = bounds.y + bounds.height * (0.4 + index * 0.1);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 5 });
    await page.mouse.up();
    await expect(strokes).toHaveCount(index + 1);
  }
  const guest = await browser.newPage();
  try {
    await guest.goto(page.url());
    await joinAs(guest, "Bea");
    await zoomToFit(guest);
    await expect(guest.locator(strokePaths)).toHaveCount(3);
  } finally {
    await guest.close();
  }
  await page.reload();
  await draw.click();
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect
      .poll(() =>
        strokes.evaluateAll((paths) =>
          paths
            .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
            .map((path) => getComputedStyle(path).fill),
        ),
      )
      .toEqual([
        colorScheme === "dark" ? "rgb(242, 242, 242)" : "rgb(29, 29, 29)",
        "rgb(0, 0, 0)",
        "rgb(255, 255, 255)",
      ]);
    await styles.click();
    const swatches = page.getByTestId("style.color").getByRole("radio");
    expect(await swatches.evaluateAll((items) => items.map((item) => item.dataset.id))).toEqual([
      "black",
      "ink-black",
      "ink-white",
      "grey",
      "light-violet",
      "violet",
      "blue",
      "light-blue",
      "yellow",
      "orange",
      "green",
      "light-green",
      "light-red",
      "red",
    ]);
    await reviewShot(page, `ink-picker-${colorScheme}`);
    await styles.click();
  }
});
