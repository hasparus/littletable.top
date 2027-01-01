import { expect, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import { joinAs, onBoard, PHONE, reviewShot, warmthAt } from "./helpers";

const NARROW_PHONE = { ...PHONE, viewport: { height: 740, width: 360 } };

async function writeDoc(page: Page, text: string) {
  await page.getByTestId("tools.more-button").click();
  await page.getByTestId("tools.more.doc").click();
  await page.mouse.click(400, 330);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("rich-text-area").locator("[contenteditable=true]")).toBeFocused();
  await page.keyboard.type(text);
  await page.getByTestId("tools.select").click();
}

async function menuOn(page: Page, text: string, item: string) {
  await onBoard(page, text).click({ button: "right" });
  await page.getByRole("menuitem", { name: item }).click();
}

const pinned = (page: Page, title: string) => page.getByRole("region", { name: title });

test("a pinned document stays on screen, takes writing, moves, and reaches everyone when shown", async ({
  browser,
  page: ada,
}) => {
  await ada.goto(`${HOST}/sign-in?name=Ada`);
  await ada.getByRole("button", { name: "New board" }).click();
  await expect(ada.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  await writeDoc(ada, "Session notes\nLoot: 40 gold");
  await ada.getByRole("button", { exact: true, name: "Styles" }).click();
  await ada.getByRole("radio", { name: /^Font — Mono/u }).click();
  await ada.getByRole("radio", { name: "Color — Blue" }).click();
  await ada.getByRole("button", { exact: true, name: "Styles" }).click();

  await menuOn(ada, "Session notes", "Pin to screen");
  const window = pinned(ada, "Session notes");
  await expect(window.getByText("Loot: 40 gold")).toBeVisible();
  await expect(window.getByText("Loot: 40 gold")).toHaveCSS("font-family", /tldraw_mono/u);
  await expect(onBoard(ada, "Loot: 40 gold")).toHaveCSS("font-family", /tldraw_mono/u);

  const anchored = await window.boundingBox();
  const inWindow = { x: anchored!.x + 40, y: anchored!.y + anchored!.height - 40 };
  expect(await warmthAt(ada, inWindow)).toBeLessThan(-20);
  await ada.mouse.move(150, 500);
  await ada.mouse.down({ button: "middle" });
  await ada.mouse.move(220, 550, { steps: 5 });
  await ada.mouse.up({ button: "middle" });
  await expect
    .poll(async () => {
      const at = await window.boundingBox();
      return { x: at?.x, y: at?.y };
    })
    .toEqual({ x: anchored!.x, y: anchored!.y });

  await window.getByRole("textbox").press("ControlOrMeta+End");
  await ada.keyboard.type(" and a ring");
  await expect(onBoard(ada, "Loot: 40 gold and a ring")).toBeVisible();

  const header = window.getByRole("heading", { name: "Session notes" });
  const before = await window.boundingBox();
  const grip = await header.boundingBox();
  await ada.mouse.move(grip!.x + grip!.width - 20, grip!.y + grip!.height / 2);
  await ada.mouse.down();
  await ada.mouse.move(grip!.x + grip!.width - 220, grip!.y + grip!.height / 2 + 120, {
    steps: 5,
  });
  await ada.mouse.up();
  await expect
    .poll(async () => {
      const after = await window.boundingBox();
      return after?.x;
    })
    .toBeCloseTo(before!.x - 200, 0);
  await reviewShot(ada, "pins-document");

  await window.getByRole("button", { name: "Unpin Session notes" }).click();
  await expect(window).toBeHidden();

  const context = await browser.newContext(NARROW_PHONE);
  const bea = await context.newPage();
  await bea.goto(ada.url());
  await joinAs(bea, "Bea");
  await expect(onBoard(bea, "Session notes")).toBeVisible();

  await menuOn(ada, "Session notes", "Show to everyone");
  await expect(pinned(ada, "Session notes")).toBeVisible();
  const shown = pinned(bea, "Session notes");
  await expect(shown.getByText("Loot: 40 gold and a ring")).toBeInViewport();
  await expect(shown.getByText("Loot: 40 gold and a ring")).toHaveCSS(
    "font-family",
    /tldraw_mono/u,
  );
  await window.getByRole("button", { name: "Unpin Session notes" }).click();
  await ada.getByRole("button", { exact: true, name: "Styles" }).click();
  await ada.getByRole("radio", { name: /^Font — Serif/u }).click();
  await expect(shown.getByText("Loot: 40 gold and a ring")).toHaveCSS(
    "font-family",
    /tldraw_serif/u,
  );
  await expect(onBoard(ada, "Loot: 40 gold and a ring")).toHaveCSS("font-family", /tldraw_serif/u);
  await reviewShot(bea, "pins-shown-phone");

  await bea.reload();
  await expect(pinned(bea, "Session notes")).toBeVisible();
  await expect(pinned(bea, "Session notes").getByText("Loot: 40 gold and a ring")).toHaveCSS(
    "font-family",
    /tldraw_serif/u,
  );
  await pinned(bea, "Session notes").getByRole("button", { name: "Unpin Session notes" }).tap();
  await expect(pinned(bea, "Session notes")).toBeHidden();
});

test("a pinned embed plays in its window", async ({ page }) => {
  const player = "https://www.youtube.com/embed/dQw4w9WgXcQ";
  await page.route("https://www.youtube.com/**", (route) =>
    route.fulfill({ body: "<h1>YouTube player</h1>", contentType: "text/html" }),
  );
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  await page.getByTestId("canvas").focus();
  // WARNING: Headless Chromium does not paste from its clipboard on Ctrl+V. Dispatch the paste event with the link.
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
  }, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  const onCanvas = page.getByTestId("canvas").locator(`iframe[src^="${player}"]`);
  await expect(onCanvas).toBeVisible();

  const box = await onCanvas.boundingBox();
  await page.mouse.click(box!.x + 8, box!.y + 8, { button: "right" });
  await page.getByRole("menuitem", { name: "Pin to screen" }).click();
  const window = pinned(page, "YouTube");
  await expect(
    window.frameLocator("iframe").getByRole("heading", { name: "YouTube player" }),
  ).toBeVisible();
});
