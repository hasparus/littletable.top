import { devices, expect, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import { joinAs, onBoard, openSheet, paperAndInk, PHONE, putNote, reviewShot } from "./helpers";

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

test("a document on a phone takes the same paper and ink as a sticky note of the same color", async ({
  browser,
}) => {
  const context = await browser.newContext({ ...PHONE, colorScheme: "light" });
  const page = await context.newPage();
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();

  const note = onBoard(page, "Potion");
  const doc = onBoard(page, "Session notes");
  const paint = async (drawing: typeof note, color: string) => {
    await drawing.click();
    await page.getByRole("button", { exact: true, name: "Styles" }).click();
    await page.getByRole("radio", { name: `Color — ${color}` }).click();
    await page.keyboard.press("Escape");
  };

  await putNote(page, { at: { x: 200, y: 180 }, text: "Potion" });
  await drawDoc(page, { x: 200, y: 480 });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("rich-text-area").locator("[contenteditable=true]")).toBeFocused();
  await reviewShot(page, "docs-phone-start");
  await page.keyboard.type("Session notes");
  await page.keyboard.press("Escape");
  await expect(doc).toBeVisible();

  const seen = new Set<string | null>();
  for (const color of ["Blue", "Light red", "Black"]) {
    await paint(note, color);
    await paint(doc, color);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect.poll(() => paperAndInk(doc)).toEqual(await paperAndInk(note));
      await reviewShot(page, `docs-${color.toLowerCase().replace(" ", "-")}-${colorScheme}`);
    }
    seen.add((await paperAndInk(doc)).paper);
  }
  expect(seen.size).toBe(3);
  await context.close();
});
