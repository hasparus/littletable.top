import { devices, expect, type Locator, type Page, test } from "@playwright/test";

import { HOST } from "../ports";
import { closeSheet, joinAs, onBoard, openSheet, PHONE, putNote, reviewShot } from "./helpers";

const DESKTOP = { ...devices["Desktop Chrome"] };
const NARROW_PHONE = { ...PHONE, viewport: { height: 740, width: 360 } };

const onPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 600;

// WARNING: Use touch on a phone so tldraw sees a coarse pointer.
const press = (page: Page, target: Locator) => (onPhone(page) ? target.tap() : target.click());

const pageButton = (page: Page) => page.getByTestId("page-menu.button");

async function goToPage(page: Page, name: string) {
  const list = page.getByTestId("page-menu.list");
  if (!(await list.isVisible())) await press(page, pageButton(page));
  await press(
    page,
    list
      .getByTestId("page-menu.item")
      .filter({ hasText: name })
      .getByRole("button", { name: "Go to page" }),
  );
  await expect(pageButton(page)).toHaveText(name);
  if (await list.isVisible()) await page.keyboard.press("Escape");
}

async function join(page: Page, url: string, name: string) {
  await page.goto(url);
  await joinAs(page, name);
}

test("a ping reaches people at the spot, beside it and on another page, and the chat leads back", async ({
  browser,
  page: ada,
}) => {
  await ada.goto(`${HOST}/sign-in?name=Ada`);
  await ada.getByRole("button", { name: "New board" }).click();
  await expect(pageButton(ada)).toHaveText("Page 1");
  await ada.getByTestId("page-menu.button").click();
  await ada.getByTestId("page-menu.create").click();
  const pageName = ada.getByTestId("page-menu.list").getByRole("textbox");
  await pageName.fill("Crypt");
  await pageName.press("Enter");
  await expect(pageButton(ada)).toHaveText("Crypt");
  await goToPage(ada, "Page 1");
  await putNote(ada, { at: { x: 420, y: 320 }, text: "Gate" });
  const search = await openSheet(ada, "Search");
  await search.getByRole("button", { name: "Add to places" }).click();
  await search.getByLabel("Place name").fill("Gate");
  await search.getByRole("button", { name: "Save" }).click();
  await closeSheet(ada, "Search");

  const [bea, cee, dee] = await Promise.all(
    [DESKTOP, DESKTOP, NARROW_PHONE].map(async (device) => {
      const context = await browser.newContext(device);
      return context.newPage();
    }),
  );
  await bea!.emulateMedia({ reducedMotion: "reduce" });
  await Promise.all([
    join(bea!, ada.url(), "Bea"),
    join(cee!, ada.url(), "Cee"),
    join(dee!, ada.url(), "Dee"),
  ]);
  await expect(onBoard(cee!, "Gate")).toBeVisible();
  await cee!.mouse.move(1200, 360);
  await cee!.mouse.down({ button: "middle" });
  await cee!.mouse.move(40, 360, { steps: 5 });
  await cee!.mouse.up({ button: "middle" });
  await expect(onBoard(cee!, "Gate")).not.toBeInViewport();
  await goToPage(dee!, "Crypt");

  const ping = async () => {
    await onBoard(ada, "Gate").click({ button: "right" });
    await ada.getByRole("menuitem", { name: "Ping here" }).click();
  };
  await ping();
  await ping();
  await expect(
    ada.getByRole("status").filter({ hasText: "Wait a moment before pinging again." }),
  ).toHaveCount(1);

  const pulse = bea!.getByRole("img", { name: "Ada pinged here" });
  await expect(pulse).toBeVisible();
  await expect(pulse.locator("span").first()).toHaveCSS("animation-name", "none");
  await expect(
    bea!.getByRole("status").filter({ hasText: "Ada pinged Gate on Page 1" }),
  ).toHaveCount(1);
  await reviewShot(bea!, "pings-here");
  await expect(ada.getByRole("img", { name: "Ada pinged here" })).toBeVisible();

  const arrow = cee!.getByRole("button", { name: "Go to Ada's ping" });
  await expect(arrow).toBeVisible();
  await reviewShot(cee!, "pings-edge");
  await arrow.click();
  await expect(cee!.getByRole("img", { name: "Ada pinged here" })).toBeInViewport();

  const notice = dee!.getByRole("group", { name: "Ada pinged Gate on Page 1" });
  await expect(notice).toBeInViewport({ ratio: 1 });
  await reviewShot(dee!, "pings-elsewhere-phone");
  await press(dee!, notice.getByRole("button", { name: "Go to Gate on Page 1" }));
  await expect(pageButton(dee!)).toHaveText("Page 1");
  await expect(onBoard(dee!, "Gate")).toBeInViewport();

  await goToPage(bea!, "Crypt");
  const chat = await openSheet(bea!, "Chat");
  const line = chat.getByRole("article").filter({ hasText: "Pinged Gate on Page 1" });
  await reviewShot(bea!, "pings-chat");
  await line.getByRole("button", { name: "Go to Gate on Page 1" }).click();
  await expect(pageButton(bea!)).toHaveText("Page 1");
  await expect(onBoard(bea!, "Gate")).toBeInViewport();
});
