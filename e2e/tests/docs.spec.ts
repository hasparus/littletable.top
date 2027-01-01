import { devices, expect, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import {
  joinAs,
  onBoard,
  openSheet,
  PHONE,
  pixelAt,
  putNote,
  reviewShot,
  warmthAt,
} from "./helpers";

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

test("a document on a phone starts neutral, takes the pencil colors, and shows what lies behind it", async ({
  browser,
}) => {
  const context = await browser.newContext({ ...PHONE, colorScheme: "light" });
  const page = await context.newPage();
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();

  await putNote(page, { at: { x: 200, y: 180 }, text: "Potion" });
  await drawDoc(page, { x: 200, y: 400 });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("rich-text-area").locator("[contenteditable=true]")).toBeFocused();
  await page.keyboard.type("Session notes");
  await page.keyboard.press("Escape");
  const doc = onBoard(page, "Session notes");
  await expect(doc).toBeVisible();

  const onNote = { x: 130, y: 130 };
  const overCanvas = { x: 200, y: 500 };
  const overYellowNote = { x: 200, y: 225 };
  expect(Math.abs(await warmthAt(page, overCanvas))).toBeLessThan(8);
  expect(await warmthAt(page, overYellowNote)).toBeGreaterThan(
    (await warmthAt(page, overCanvas)) + 10,
  );

  const paint = async (color: string) => {
    await doc.click();
    await page.getByRole("button", { exact: true, name: "Styles" }).click();
    await page.getByRole("radio", { name: `Color — ${color}` }).click();
    await page.keyboard.press("Escape");
  };
  await paint("Blue");
  await expect.poll(() => warmthAt(page, overCanvas)).toBeLessThan(-10);
  expect(await warmthAt(page, overYellowNote)).toBeGreaterThan(
    (await warmthAt(page, overCanvas)) + 10,
  );
  await reviewShot(page, "docs-blue-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => warmthAt(page, onNote)).toBeLessThan(20);
  await expect.poll(() => warmthAt(page, overCanvas)).toBeLessThan(-10);
  await reviewShot(page, "docs-blue-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => warmthAt(page, onNote)).toBeGreaterThan(50);
  await paint("Light red");
  await expect.poll(() => warmthAt(page, overCanvas)).toBeGreaterThan(10);

  const onScreen = async (ink: "Black" | "White", colorScheme: "dark" | "light") => {
    await page.emulateMedia({ colorScheme });
    await expect
      .poll(() => warmthAt(page, onNote).then((warmth) => warmth > 50))
      .toBe(colorScheme === "light");
    const { green } = await pixelAt(page, overCanvas);
    if (ink === "White") expect(green).toBeGreaterThan(200);
    else expect(green).toBeLessThan(80);
    await reviewShot(page, `docs-${ink.toLowerCase()}-${colorScheme}`);
    return [await pixelAt(page, overCanvas), await pixelAt(page, overYellowNote)];
  };
  for (const ink of ["White", "Black"] as const) {
    await page.emulateMedia({ colorScheme: "light" });
    await paint(ink);
    await expect.poll(async () => Math.abs(await warmthAt(page, overYellowNote))).toBeLessThan(5);
    const inLight = await onScreen(ink, "light");
    expect(await onScreen(ink, "dark")).toEqual(inLight);
    expect(inLight[0]).toEqual(inLight[1]);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => warmthAt(page, onNote)).toBeGreaterThan(50);

  await paint("Blue");
  await page.keyboard.press("ControlOrMeta+-");
  const atHalfZoom = ({ x, y }: typeof overCanvas) => {
    const { height, width } = page.viewportSize()!;
    return { x: (x + width / 2) / 2, y: (y + height / 2) / 2 };
  };
  await expect.poll(() => warmthAt(page, atHalfZoom(onNote))).toBeGreaterThan(50);
  const clear = await warmthAt(page, atHalfZoom(overCanvas));
  const justAboveBottomEdge = await warmthAt(page, atHalfZoom({ x: 200, y: 585 }));
  expect(Math.abs(justAboveBottomEdge - clear)).toBeLessThan(5);
  expect(await warmthAt(page, atHalfZoom(overYellowNote))).toBeGreaterThan(clear + 10);
  await reviewShot(page, "docs-zoomed-out");
  await context.close();
});
