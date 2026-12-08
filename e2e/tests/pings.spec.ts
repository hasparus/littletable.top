import { devices, expect, type Locator, type Page, test } from "@playwright/test";

import { boardAt, HOST, STANDALONE } from "../ports";
import {
  closeSheet,
  joinAs,
  onBoard,
  openSheet,
  PHONE,
  putNote,
  reviewShot,
  signInAs,
} from "./helpers";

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

async function newBoard(page: Page) {
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await expect(pageButton(page)).toHaveText("Page 1");
}

// WARNING: Playwright has no touch hold. Hold one finger through the DevTools protocol until the menu opens.
async function longPress(page: Page, at: { x: number; y: number }, menu: Locator) {
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { touchPoints: [at], type: "touchStart" });
  await expect(menu).toBeVisible();
  await touch.send("Input.dispatchTouchEvent", { touchPoints: [], type: "touchEnd" });
  await touch.detach();
}

test("a ping reaches people at the spot, beside it and on another page, and the chat leads back", async ({
  browser,
  page: ada,
}) => {
  await newBoard(ada);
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
  const ownPulse = ada.getByRole("img", { name: "Ada pinged here" });
  await expect(ownPulse.locator("span").first()).toHaveCSS("animation-name", "ping");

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

test("on a phone a long press pings in Polish, and a spot outside every place names only its page", async ({
  browser,
  page: ada,
}) => {
  await newBoard(ada);
  const phone = await browser.newContext(NARROW_PHONE);
  const ola = await phone.newPage();
  await ola.goto(`${ada.url()}?lang=pl`);
  await ola.getByLabel("Twoje imię").fill("Ola");
  await ola.getByRole("button", { name: "Dołącz do tablicy" }).click();
  await expect(ola.getByRole("button", { exact: true, name: "Kości" })).toBeVisible();
  await ola.getByRole("button", { name: /^Zaznacz\b/u }).click();

  const pingHere = ola.getByRole("menuitem", { name: "Wskaż to miejsce" });
  const spot = { x: 180, y: 300 };
  await longPress(ola, spot, pingHere);
  await reviewShot(ola, "pings-menu-phone");
  await pingHere.tap();
  await expect(ola.getByRole("img", { name: "Ola wskazuje to miejsce" })).toBeInViewport();
  await expect(ada.getByRole("status").filter({ hasText: "Ola pinged Page 1" })).toHaveCount(1);
  await expect(ada.getByRole("img", { name: "Ola pinged here" })).toBeVisible();

  await longPress(ola, spot, pingHere);
  await pingHere.tap();
  await expect(
    ola.getByRole("status").filter({ hasText: "Zaczekaj chwilę przed kolejnym wskazaniem." }),
  ).toHaveCount(1);

  const chat = await openSheet(ada, "Chat");
  const line = chat.getByRole("article").filter({ hasText: "Pinged Page 1" });
  await expect(line.getByRole("button", { name: "Go to Page 1" })).toBeVisible();
});

test("the owner's secret layer offers no ping", async ({ page: owner }) => {
  await owner.goto(`${STANDALONE}/`);
  await owner
    .locator("[data-public-board-controls]")
    .getByRole("link", { name: "Sign in" })
    .click();
  await signInAs(owner, "Game master");
  await owner.getByRole("button", { name: "New board" }).click();
  await expect(owner).toHaveURL(boardAt(STANDALONE));
  await expect(owner.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  const menu = owner.getByRole("menu");
  const pingHere = menu.getByRole("menuitem", { name: "Ping here" });
  const openMenu = async () => {
    await owner.mouse.click(640, 360, { button: "right" });
    await expect(menu).toBeVisible();
  };

  await openMenu();
  await expect(pingHere).toBeVisible();
  await owner.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const secretLayer = owner.getByRole("button", { name: "Secret layer" });
  await secretLayer.click();
  await expect(secretLayer).toHaveAttribute("aria-pressed", "true");
  await openMenu();
  await expect(menu.getByRole("menuitem").first()).toBeVisible();
  await expect(pingHere).toHaveCount(0);
});
