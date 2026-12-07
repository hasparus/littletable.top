import { devices, expect, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import { joinAs, onBoard, openSheet, reviewShot } from "./helpers";

const DESKTOP = { ...devices["Desktop Chrome"] };

async function drawDoc(page: Page, at: { x: number; y: number }) {
  await page.getByTestId("tools.more-button").click();
  await page.getByTestId("tools.more.doc").click();
  await page.mouse.click(at.x, at.y);
}

test("a document from the toolbar's More menu holds long notes that the table can read and search", async ({
  browser,
  page: ada,
}) => {
  await ada.goto(`${HOST}/sign-in?name=Ada`);
  await ada.getByRole("button", { name: "New board" }).click();
  await expect(ada.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();

  await drawDoc(ada, { x: 640, y: 330 });
  const lines = Array.from({ length: 40 }, (_, index) => `Session note ${index + 1}`);
  await ada.keyboard.press("Enter");
  const writing = ada.getByTestId("rich-text-area");
  await expect(writing.locator("[contenteditable=true]")).toBeFocused();
  await ada.keyboard.type(lines.join("\n"));
  await expect(writing.getByText("Session note 40", { exact: true })).toBeInViewport();
  await expect(writing.getByText("Session note 1", { exact: true })).not.toBeInViewport();
  await ada.getByTestId("tools.select").click();
  await ada.getByRole("button", { exact: true, name: "Styles" }).click();
  await ada.getByRole("radio", { name: /^Font — Serif/u }).click();
  await expect(onBoard(ada, "Session note 1")).toHaveCSS("font-family", /tldraw_serif/u);
  await reviewShot(ada, "docs-written");

  const context = await browser.newContext(DESKTOP);
  const bea = await context.newPage();
  await bea.goto(ada.url());
  await joinAs(bea, "Bea");
  await expect(onBoard(bea, "Session note 1")).toBeVisible();
  await expect(onBoard(bea, "Session note 1")).toHaveCSS("font-family", /tldraw_serif/u);
  await expect(onBoard(bea, "Session note 40")).not.toBeInViewport();

  await openSheet(bea, "Search");
  await bea.getByRole("combobox", { name: "Search the board" }).fill("note 40");
  await expect(
    bea.getByRole("listbox", { name: "Results" }).getByRole("option").first(),
  ).toContainText("Session note 40");
});
