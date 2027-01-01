import {
  type Browser,
  devices,
  expect,
  type Locator,
  type Page,
  type Request,
  test,
} from "@playwright/test";

import { legacyNotation, notationPool } from "../../src/dice-notation";
import { MIN_ROLL_INTERVAL_MS } from "../../src/limits";
import { HOST } from "../ports";
import {
  closeSheet,
  collectCspViolations,
  expectNoCspViolations,
  joinAs,
  openRollLog,
  openSheet,
  PHONE,
  reviewShot,
  sheet,
} from "./helpers";

const tray = (page: Page): Locator => page.locator("[data-dice-tier]");
const diceCanvas = (page: Page): Locator => tray(page).locator("canvas");
const toast = (page: Page): Locator => page.getByRole("button", { exact: true, name: "Close" });
const playerToast = (screen: Page, name: string) => toast(screen).filter({ hasText: name });
const resting = (screen: Page, sides: number) =>
  tray(screen).getByRole("button", { name: `Roll d${sides} again`, exact: true });
const dieLabels = (container: Locator) =>
  container
    .getByRole("img")
    .evaluateAll((dice) => dice.map((die) => die.getAttribute("aria-label")));
const isRollRequest = (request: Request) =>
  request.method() === "POST" && new URL(request.url()).pathname.endsWith("/roll");

// WARNING: Disable animations in tray screenshots so a fading control cannot break the pixel comparison.
const shoot = async (target: Locator): Promise<Buffer> =>
  target.screenshot({
    animations: "disabled",
    style: "[data-dice-toast] { visibility: hidden !important }",
  });

async function shows(target: Locator, expected: Buffer): Promise<boolean> {
  const shot = await shoot(target);
  return shot.equals(expected);
}

async function setVisibility(target: Locator, visibility: string): Promise<void> {
  await target.evaluate((element: HTMLElement, value) => {
    element.style.visibility = value;
  }, visibility);
}

async function startBoard(page: Page): Promise<string> {
  await collectCspViolations(page);
  await page.goto(`${HOST}/sign-in?name=Ada`);
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  return page.url();
}

async function guestOn(browser: Browser, url: string, options = {}): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await collectCspViolations(page);
  await page.goto(url);
  await joinAs(page, "Bea");
  return page;
}

async function fillPool(page: Page, pool: number[]): Promise<Locator> {
  const dice = await openSheet(page, "Dice");
  for (const sides of pool) {
    await dice.getByRole("button", { exact: true, name: `Add d${sides}` }).click();
  }
  return dice;
}

async function roll(page: Page, pool: number[]): Promise<void> {
  const dice = await fillPool(page, pool);
  await dice.getByRole("button", { name: /^Roll \d*d\d/u }).click();
  await expect(dice).toBeHidden();
}

test("dice use light palette bodies and white numerals in both board themes", async ({ page }) => {
  await startBoard(page);
  await page.getByRole("button", { name: /^Select\b/u }).click();
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const [pen, expected] of [
      ["Black", "rgb(248, 90, 60)"],
      ["White", "rgb(248, 90, 60)"],
      ["Blue", "rgb(68, 101, 233)"],
      ["Red", "rgb(224, 49, 49)"],
      ["Green", "rgb(9, 146, 104)"],
    ] as const) {
      if (pen === "White") {
        await page.getByTestId("canvas").click({ position: { x: 400, y: 300 } });
        await page.keyboard.press("Alt+t");
      } else {
        const styles = page.getByRole("button", { exact: true, name: "Styles" });
        await styles.click();
        await page.getByRole("radio", { name: new RegExp(`Color — ${pen}\\b`, "u") }).click();
        await styles.click();
      }
      await roll(page, [6]);
      const die = toast(page).getByRole("img");
      await expect(die.locator("rect")).toHaveCSS("fill", expected);
      await expect(die.locator("text")).toHaveCSS("fill", "rgb(255, 255, 255)");
      await toast(page).click();
    }
  }
});

test("a roll lands the same on two screens and its toast can be dismissed", async ({
  browser,
  page,
}, testInfo) => {
  const boardUrl = await startBoard(page);
  const guest = await guestOn(browser, boardUrl);

  await page.getByRole("button", { name: /^Select\b/u }).click();
  await page.getByRole("button", { exact: true, name: "Styles" }).click();
  await page.getByRole("radio", { name: /Red/u }).click();
  await page.getByRole("button", { exact: true, name: "Styles" }).click();
  await roll(page, [4, 6, 8, 10, 12, 20, 100]);
  const shots: Buffer[] = [];
  for (const [name, screen] of [
    ["roller", page],
    ["watcher", guest],
  ] as const) {
    await expect(diceCanvas(screen)).toBeVisible();
    await expect(toast(screen)).toBeVisible();
    await expect(toast(screen)).toContainText("Ada");
    await expect(toast(screen).getByRole("img").first().locator("polygon")).toHaveCSS(
      "fill",
      "rgb(224, 49, 49)",
    );
    // WARNING: Hide the board during pixel comparisons so the other browser’s cursor cannot affect them.
    await setVisibility(screen.locator(".tl-container"), "hidden");
    const shot = await shoot(tray(screen));
    await testInfo.attach(`tray-${name}.png`, { body: shot, contentType: "image/png" });
    shots.push(shot);
    if (screen === page) {
      await setVisibility(diceCanvas(page), "hidden");
      expect(await shows(tray(page), shot), "dice were drawn").toBe(false);
      await setVisibility(diceCanvas(page), "");
    }
    await setVisibility(screen.locator(".tl-container"), "");
  }
  expect(shots[0]!.equals(shots[1]!), "both screens show the same tray").toBe(true);

  const reachesBoard = await tray(page).evaluate((element) => {
    const box = element.getBoundingClientRect();
    return [0.25, 0.5, 0.75].some((x) =>
      [0.25, 0.5, 0.75].some((y) => {
        const hit = document.elementFromPoint(box.x + box.width * x, box.y + box.height * y);
        return hit !== null && !element.contains(hit) && hit.closest(".tl-container") !== null;
      }),
    );
  });
  expect(reachesBoard).toBe(true);

  await toast(page).click();
  await expect(tray(page)).toBeVisible();
  await expect(toast(page)).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  const dice = await openSheet(page, "Dice");
  await expect(sheet(page, "Roll log")).toBeHidden();
  const log = await openRollLog(dice);
  await expect(log.getByRole("listitem")).toHaveCount(1);
  await closeSheet(page, "Roll log");
  await closeSheet(page, "Dice");
  await expect(tray(page).locator("[data-die-object]")).toHaveCount(7);
  await expect(toast(page)).toHaveCount(0);

  await expectNoCspViolations(page);
  await expectNoCspViolations(guest);
  await guest.context().close();
});

test("a desktop throw spreads over the wide screen, and a phone watches the same tray", async ({
  browser,
  page,
}) => {
  await page.setViewportSize({ height: 800, width: 1280 });
  const boardUrl = await startBoard(page);
  const phone = await guestOn(browser, boardUrl, PHONE);
  const thrown = page.waitForRequest(isRollRequest);
  await roll(
    page,
    Array.from({ length: 12 }, () => 6),
  );
  const request = await thrown;
  const { aspect } = request.postDataJSON();
  const area = (await tray(page).boundingBox())!;
  expect(aspect).toBeCloseTo(area.width / area.height, 1);

  const centres = async (screen: Page) => {
    await expect(toast(screen)).toBeVisible();
    const dice = resting(screen, 6);
    await expect(dice).toHaveCount(12);
    const boxes = await dice.evaluateAll((all) =>
      all.map((die) => {
        const box = die.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }),
    );
    return { boxes, host: (await tray(screen).boundingBox())! };
  };
  const desktop = await centres(page);
  const baseTrayColumn = (desktop.host.height * 10.8) / 14.8;
  const middle = desktop.host.x + desktop.host.width / 2;
  expect(desktop.boxes.some(({ x }) => Math.abs(x - middle) > baseTrayColumn / 2)).toBe(true);

  const placesWithinSpread = ({ boxes }: Awaited<ReturnType<typeof centres>>) => {
    const xs = boxes.map(({ x }) => x);
    const left = Math.min(...xs);
    const width = Math.max(...xs) - left;
    const top = Math.min(...boxes.map(({ y }) => y));
    return boxes.map(({ x, y }) => ({ x: (x - left) / width, y: (y - top) / width }));
  };
  const watched = placesWithinSpread(await centres(phone));
  for (const { x, y } of placesWithinSpread(desktop)) {
    const index = watched.findIndex((die) => Math.hypot(die.x - x, die.y - y) < 0.01);
    expect(index).toBeGreaterThanOrEqual(0);
    watched.splice(index, 1);
  }
  await expectNoCspViolations(page);
  await expectNoCspViolations(phone);
  await phone.context().close();
});

test("an exploding roll lands on both players’ trays", async ({ page, browser }) => {
  const guest = await guestOn(browser, await startBoard(page));
  try {
    const dice = await openSheet(page, "Dice");
    const notation = dice.getByRole("textbox", { name: "Dice notation" });
    await notation.fill("d6x1>=1");
    const other = await fillPool(guest, [8]);
    await Promise.all([
      notation.press("Enter"),
      other.getByRole("button", { exact: true, name: "Roll d8" }).click(),
    ]);
    await expect(dice).toBeHidden();
    for (const screen of [page, guest]) {
      await expect(diceCanvas(screen)).toHaveCount(1);
      await expect(resting(screen, 6)).toHaveCount(2, { timeout: 15_000 });
      await expect(resting(screen, 8)).toHaveCount(1);
      await expect(playerToast(screen, "Ada")).toHaveCount(1);
      await expect(playerToast(screen, "Ada").getByRole("img", { name: /^d6:/u })).toHaveCount(2);
    }
    expect(await dieLabels(playerToast(guest, "Ada"))).toEqual(
      await dieLabels(playerToast(page, "Ada")),
    );
    await guest.reload();
    await expect(resting(guest, 6)).toHaveCount(2);
  } finally {
    await guest.context().close();
  }
});

test("a Fate roll leaves the physical dice on the tray", async ({ page }) => {
  await page.route("**/assets/dice-scene-*.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: [
        "export function createDiceThrow(host) {",
        "  host.dataset.diceTier = 'test';",
        "  const control = document.createElement('button');",
        "  control.dataset.dieObject = '';",
        "  control.textContent = 'Roll this die again';",
        "  return { sync(history, input) { host.append(control); for(const roll of history.events) input.settled(roll.id); }, dispose() { control.remove(); } };",
        "}",
      ].join("\n"),
    }),
  );
  await startBoard(page);
  await roll(page, [6]);
  const control = tray(page).locator("[data-die-object]");
  await expect(control).toBeVisible();

  // WARNING: The stub settles instantly, before this player's next roll is allowed.
  await page.waitForTimeout(MIN_ROLL_INTERVAL_MS);
  const dice = await openSheet(page, "Dice");
  const notation = dice.getByRole("textbox", { name: "Dice notation" });
  await notation.fill("dF");
  await notation.press("Enter");
  await expect(dice).toBeHidden();
  await expect(toast(page).getByRole("img", { name: /^dF:/u })).toBeVisible();
  await expect(control).toBeVisible();

  await page.waitForTimeout(MIN_ROLL_INTERVAL_MS);
  await roll(page, [6]);
  await expect(control).toBeVisible();
});

const trash = (page: Page) => tray(page).getByText("Drop to remove", { exact: true });

async function dragToTrash(page: Page, die: Locator) {
  const start = await boxOf(die);
  await die.hover();
  await page.mouse.down();
  await expect(trash(page)).toBeVisible();
  const { x, y, width, height } = await boxOf(trash(page));
  const offset = start.x + start.width / 2 < x + width / 2 ? 24 : -24;
  await page.mouse.move(x + width / 2 + offset, y + height / 2, { steps: 4 });
  await expect(trash(page)).toHaveAttribute("data-over", "");
}

test("only dropping a die in the trash removes it without rerolling", async ({ page }) => {
  await startBoard(page);
  await roll(page, [6, 6]);
  const dice = resting(page, 6);
  await expect(dice).toHaveCount(2);
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (isRollRequest(request)) requests.push(request);
  });

  await expect(trash(page)).toBeHidden();
  await dice.first().click();
  await expect(dice).toHaveCount(2);
  await expect(trash(page)).toBeHidden();

  const before = await shoot(diceCanvas(page));
  await dragToTrash(page, dice.first());
  await page.mouse.up();
  await expect(trash(page)).toBeHidden();
  await expect(dice).toHaveCount(1);
  expect(await shows(diceCanvas(page), before)).toBe(false);
  await expect(toast(page)).toBeVisible();
  const log = await openRollLog(await openSheet(page, "Dice"));
  await expect(log.getByRole("listitem")).toHaveCount(1);
  expect(requests).toHaveLength(0);
});

test("a settled die can be dragged and thrown with the pointer", async ({ page }) => {
  await startBoard(page);
  await roll(page, [6]);
  const die = tray(page).locator("[data-die-object]");
  await expect(die).toBeVisible();
  const before = (await die.boundingBox())!;
  const x = before.x + before.width / 2;
  const y = before.y + before.height / 2;
  const dx = x < page.viewportSize()!.width / 2 ? 56 : -56;
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (isRollRequest(request)) requests.push(request);
  });

  await page.mouse.click(x, y, { delay: 400 });
  await expect(die).toBeVisible();
  expect(requests).toHaveLength(0);

  await dragToTrash(page, die);
  const zone = await boxOf(trash(page));
  await page.mouse.move(x + dx, Math.max(y - 24, zone.y + zone.height + 20), { steps: 4 });
  await expect(trash(page)).not.toHaveAttribute("data-over", "");
  await expect
    .poll(async () => Math.abs((await die.boundingBox())!.x - before.x))
    .toBeGreaterThan(4);

  const thrown = page.waitForRequest(isRollRequest);
  await page.mouse.up();
  const request = await thrown;
  await expect(trash(page)).toBeHidden();
  expect(request.postDataJSON()).toMatchObject({
    dice: [6],
    launch: {
      vx: expect.any(Number),
      vz: expect.any(Number),
      x: expect.any(Number),
      z: expect.any(Number),
    },
  });
  const log = await openRollLog(await openSheet(page, "Dice"));
  await expect(log.getByRole("listitem")).toHaveCount(2);
  expect(requests).toEqual([request]);
});

async function swipeDown(page: Page, target: Locator, distance: number) {
  const { x, y, width, height } = (await target.boundingBox())!;
  const start = { x: x + width / 2, y: y + height / 2 };
  const travel = Math.min(distance, page.viewportSize()!.height - start.y - 12);
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    for (const fraction of [0.2, 0.5, 1]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ ...start, y: start.y + fraction * travel }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await touch.detach();
  }
}

test.describe("phone touch input", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE.viewport });

  test("a downward swipe that starts on a die keeps the Dice sheet open", async ({ page }) => {
    await startBoard(page);
    const dice = await fillPool(page, [6]);
    const die = dice.getByRole("button", { name: "Remove d6", exact: true });
    await swipeDown(page, die, 150);
    await expect(dice.getByRole("button", { name: "Roll d6", exact: true })).toBeVisible();
    await expect(die).toBeVisible();
  });

  test("a tap keeps the die, a cancelled drag restores it and a touch drop removes it", async ({
    page,
  }) => {
    await startBoard(page);
    await roll(page, [6]);
    const die = resting(page, 6);
    await die.tap();
    await expect(die).toBeVisible();
    await expect(trash(page)).toBeHidden();
    const original = await boxOf(die);
    const start = { x: original.x + original.width / 2, y: original.y + original.height / 2 };
    const touch = await page.context().newCDPSession(page);
    try {
      for (const type of ["touchCancel", "touchEnd"] as const) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await expect(trash(page)).toBeVisible();
        const box = await boxOf(trash(page));
        const center = box.x + box.width / 2;
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: center + (start.x < center ? 32 : -32), y: box.y + box.height / 2 }],
        });
        await expect(trash(page)).toHaveAttribute("data-over", "");
        await touch.send("Input.dispatchTouchEvent", { type, touchPoints: [] });
        await expect(trash(page)).toBeHidden();
        if (type === "touchCancel") expect(await boxOf(die)).toEqual(original);
      }
    } finally {
      await touch.detach();
    }
    await expect(die).toHaveCount(0);
    await expect(toast(page)).toBeVisible();
  });

  test("a downward touch drag throws a settled die on the board", async ({ page }) => {
    await startBoard(page);
    await roll(page, [6]);
    const die = resting(page, 6);
    await expect(die).toBeVisible();

    const thrown = page.waitForRequest(isRollRequest, { timeout: 10_000 });
    await swipeDown(page, die, PHONE.viewport.height);
    expect((await thrown).postDataJSON()).toMatchObject({
      dice: [6],
      launch: { z: expect.any(Number), vz: expect.any(Number) },
    });
  });
});

test("two phones show the same kept dice, modifier and total in the tray, toast and log", async ({
  browser,
  page,
}, testInfo) => {
  const viewport = { height: 740, width: 360 };
  await page.setViewportSize(viewport);
  const boardUrl = await startBoard(page);
  const guest = await guestOn(browser, boardUrl, { viewport });
  const dice = await openSheet(page, "Dice");
  const notation = dice.getByRole("textbox", { name: "Dice notation" });
  await notation.fill("3d6kh4");
  await notation.press("Enter");
  await expect(dice.getByRole("status")).toHaveText(
    "Keep or drop at least one die and at most the number of dice in the group.",
  );
  const emptyLog = await openRollLog(dice);
  await expect(emptyLog.getByRole("listitem")).toHaveCount(0);
  await closeSheet(page, "Roll log");

  await notation.fill("2d20kl1 − 2");
  await closeSheet(page, "Dice");
  await openSheet(page, "People");
  await closeSheet(page, "People");
  await openSheet(page, "Dice");
  await expect(notation).toHaveValue("2d20kl1 − 2");
  await expect(dice.getByRole("button", { name: "Roll 2d20kl1 − 2" })).toBeEnabled();
  await reviewShot(page, "dice-notation-keep-lowest-phone");
  await notation.fill("3d6kh2 + 3");
  await reviewShot(page, "dice-notation-keep-highest-phone");
  await notation.press("Enter");
  await expect(dice).toBeHidden();
  await openSheet(page, "Dice");
  await expect(dice.getByRole("button", { name: "Roll 3d6kh2 + 3 again" })).toBeVisible();
  await closeSheet(page, "Dice");

  const result = toast(page);
  await expect(result.getByRole("img", { name: /\(dropped\)$/u })).toHaveCount(1);
  const expected = await dieLabels(result);
  const values = expected.map((label) => Number(/^d6: (\d+)/u.exec(label ?? "")?.[1]));
  const dropped = expected.findIndex((label) => label?.endsWith("(dropped)"));
  const kept = values.filter((_, index) => index !== dropped);
  expect(values[dropped]).toBe(Math.min(...values));
  const total = kept[0]! + kept[1]! + 3;
  const shots: Buffer[] = [];
  for (const [name, screen] of [
    ["roller", page],
    ["watcher", guest],
  ] as const) {
    await expect(toast(screen).getByRole("img", { name: expected[dropped]! })).toBeVisible();
    expect(await dieLabels(toast(screen))).toEqual(expected);
    await expect(toast(screen)).toHaveText(new RegExp(`\\+ 3 =\\s*${total}$`, "u"));
    await expect(screen.getByText(`Kept ${kept.join(", ")}`, { exact: false })).toBeAttached();
    await expect(diceCanvas(screen)).toBeVisible();

    await setVisibility(screen.locator(".tl-container"), "hidden");
    const shot = await shoot(tray(screen));
    await testInfo.attach(`notation-tray-${name}.png`, { body: shot, contentType: "image/png" });
    shots.push(shot);
    await setVisibility(screen.locator(".tl-container"), "");

    const log = await openRollLog(await openSheet(screen, "Dice"));
    const entry = log.getByRole("listitem").first();
    await expect(entry.getByText("3d6kh2 + 3", { exact: true })).toBeVisible();
    await expect(entry.getByText(`Total: ${total}`, { exact: false })).toBeAttached();
    expect(await dieLabels(entry)).toEqual(expected);
    if (screen === page) await reviewShot(screen, "dice-notation-result-phone");
    await closeSheet(screen, "Roll log");
    await closeSheet(screen, "Dice");
  }
  expect(shots[0]!.equals(shots[1]!)).toBe(true);
  await guest.context().close();
});

test("roll history scrolls in a modal and Escape returns focus to the dice panel", async ({
  page,
}) => {
  await page.setViewportSize({ height: 520, width: 360 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.route("**/rooms/*/rolls", (route) =>
    route.fulfill({
      json: Array.from({ length: 24 }, (_, index) => ({
        at: Date.UTC(2026, 10, 25, 14, 0, index),
        dice: [{ sides: 6, value: (index % 6) + 1 }],
        id: index + 1,
        name: `Roller ${index + 1}`,
        seed: null,
        sub: `roller-${index + 1}`,
      })),
    }),
  );
  await startBoard(page);
  const dice = await openSheet(page, "Dice");
  const trigger = dice.getByRole("button", { exact: true, name: "Roll log" });
  const diceBounds = await boxOf(dice);
  const log = await openRollLog(dice);
  const close = log.getByRole("button", { name: "Close" });
  const heading = log.getByRole("heading", { name: "Roll log" });
  const entries = log.getByRole("listitem");
  const mobileLog = await boxOf(log);
  expect(mobileLog.width).toBe(diceBounds.width);
  await expect(heading).toBeFocused();
  await expect(entries.first()).toContainText("Roller 24");
  await expect(entries.last()).toContainText("Roller 1");
  await expect(entries.last()).not.toBeInViewport();
  await heading.press("End");
  await expect(entries.last()).toBeInViewport();
  await expect(close).toBeInViewport();
  await reviewShot(page, "roll-log-scroll-phone");

  await heading.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(log).toBeHidden();
  await expect(dice).toBeVisible();
  await expect(trigger).toBeFocused();
  await openRollLog(dice);
  await expect(entries.first()).toBeInViewport();
  await reviewShot(page, "roll-log-phone");

  await page.keyboard.press("ControlOrMeta+f");
  await expect(log).toBeVisible();
  await page.mouse.click(1, 1);
  await expect(log).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.setViewportSize({ height: 800, width: 1024 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const wideDice = await boxOf(dice);
  await openRollLog(dice);
  const wideLog = await boxOf(log);
  expect(wideLog.width).toBe(wideDice.width);
  await reviewShot(page, "roll-log-desktop");
});

type Box = { height: number; width: number; x: number; y: number };

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const boxOf = async (target: Locator): Promise<Box> => (await target.boundingBox())!;

const menuZone = (page: Page): Locator => page.locator(".tlui-menu-zone");

async function expectInMenuRow(page: Page): Promise<Box> {
  const button = await boxOf(page.getByTestId("main-menu.button"));
  const zone = await boxOf(menuZone(page));
  await expect
    .poll(async () => {
      const box = await boxOf(toast(page));
      return Math.round(box.y + box.height / 2 - (button.y + button.height / 2));
    })
    .toBe(0);
  const box = await boxOf(toast(page));
  expect(overlap(box, zone)).toBe(false);
  return box;
}

async function expectClearOfTopRow(page: Page): Promise<Box> {
  const controls = [menuZone(page), page.locator("[data-board-sharing]")];
  await expect
    .poll(async () => {
      const box = await boxOf(toast(page));
      for (const control of controls) {
        if (overlap(box, await boxOf(control))) return false;
      }
      return true;
    })
    .toBe(true);
  const box = await boxOf(toast(page));
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  return box;
}

test("the toast keeps clear of the top row on a phone, whose menu stays put, on one line", async ({
  page,
}) => {
  await page.setViewportSize({ height: 740, width: 360 });
  await startBoard(page);
  const menu = page.getByTestId("main-menu.button");
  const pageMenu = page.getByTestId("page-menu.button");
  const atRest = [await boxOf(menu), await boxOf(pageMenu)];
  await roll(page, [20, 20, 20, 20, 6, 6, 6, 6, 8, 8, 8, 8, 10, 10, 12, 12, 4, 4, 100, 100]);
  await expect(toast(page)).toBeVisible();

  const box = await expectClearOfTopRow(page);
  expect(box.height).toBeLessThan(40);
  expect([await boxOf(menu), await boxOf(pageMenu)]).toEqual(atRest);
  const rows = await toast(page)
    .getByRole("img")
    .evaluateAll((dice) => new Set(dice.map((die) => die.getBoundingClientRect().top)).size);
  expect(rows).toBe(1);
  const sum = toast(page).getByText(/^\d+$/u).last();
  const end = await boxOf(sum);
  expect(end.x + end.width).toBeLessThanOrEqual(box.x + box.width);

  const tray = await boxOf(page.locator("[data-dice-tier]"));
  expect(tray.y).toBeGreaterThanOrEqual(box.y + box.height);
  const zone = await boxOf(menuZone(page));
  expect(tray.y).toBeGreaterThanOrEqual(zone.y + zone.height);

  await toast(page).click();
  await expect(toast(page)).toHaveCount(0);
  expect([await boxOf(menu), await boxOf(pageMenu)]).toEqual(atRest);
});

test("the hamburger menu paints above the visible dice tray", async ({ page }) => {
  await page.setViewportSize({ height: 740, width: 390 });
  await startBoard(page);
  await roll(page, [6, 20]);
  await expect(toast(page)).toBeVisible();
  const canvas = diceCanvas(page);
  await expect(canvas).toBeVisible();
  const dice = await shoot(tray(page));
  await setVisibility(canvas, "hidden");
  expect(await shows(tray(page), dice), "dice are painted over the board").toBe(false);
  await setVisibility(canvas, "");

  await page.getByTestId("main-menu.button").click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await reviewShot(page, "dice-hamburger-menu");
  const menuBox = await boxOf(menu);
  const canvasBox = await boxOf(canvas);
  const top = Math.max(menuBox.y, canvasBox.y) + 10;
  const bottom = Math.min(menuBox.y + menuBox.height, canvasBox.y + canvasBox.height) - 10;
  expect(bottom).toBeGreaterThan(top);
  const pixels = () =>
    page.screenshot({
      animations: "disabled",
      clip: { height: bottom - top, width: menuBox.width - 20, x: menuBox.x + 10, y: top },
    });
  await canvas.evaluate((element) => {
    element.style.backgroundColor = "magenta";
  });
  const aboveDice = await pixels();
  await setVisibility(canvas, "hidden");
  const withoutDice = await pixels();
  expect(withoutDice.equals(aboveDice), "the overlapping canvas cannot cover the menu").toBe(true);
});

test.describe("phone coin", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 839 } });
  test("a tossed coin shows the name of its side in the toast and the log", async ({ page }) => {
    await startBoard(page);
    const dice = await openSheet(page, "Dice");
    await dice.getByRole("button", { exact: true, name: "Add d2" }).click();
    const field = dice.getByRole("textbox", { name: "Dice notation" });
    await expect(field).toHaveValue("d2");
    await reviewShot(page, "coin-picker");
    await field.fill("d2{tails,heads}");
    await dice.getByRole("button", { name: "Roll d2{tails,heads}", exact: true }).click();
    await expect(resting(page, 2)).toBeVisible();
    const landed = toast(page).getByRole("img", { name: /^d2: (?:heads|tails)$/u });
    await expect(landed).toBeVisible();
    await reviewShot(page, "coin-landed");
    const label = (await landed.getAttribute("aria-label"))!;
    const log = await openRollLog(await openSheet(page, "Dice"));
    await expect(log.getByRole("img", { exact: true, name: label })).toBeVisible();
    await expect(log.getByText("Total:")).toHaveCount(0);
    await reviewShot(page, "coin-log");
  });
});

test("players share one tray and can reroll another player's die without cloning it", async ({
  browser,
  page,
}, testInfo) => {
  const boardUrl = await startBoard(page);
  const guest = await guestOn(browser, boardUrl);
  try {
    await guest.clock.setFixedTime(new Date(Date.now() + 120_000));
    const [adaDice, beaDice] = await Promise.all([fillPool(page, [20, 8]), fillPool(guest, [6])]);
    await Promise.all([
      adaDice.getByRole("button", { name: "Roll d8 + d20", exact: true }).click(),
      beaDice.getByRole("button", { exact: true, name: "Roll d6" }).click(),
    ]);
    await expect(adaDice).toBeHidden();
    await expect(beaDice).toBeHidden();

    for (const screen of [page, guest]) {
      await expect(diceCanvas(screen)).toHaveCount(1);
      await expect(resting(screen, 20)).toBeVisible();
      await expect(resting(screen, 6)).toBeVisible();
      const ada = playerToast(screen, "Ada");
      const bea = playerToast(screen, "Bea");
      await expect(ada.getByRole("img", { name: /^d20:/u })).toBeVisible();
      await expect(bea.getByRole("img", { name: /^d6:/u })).toBeVisible();
      await expect.poll(async () => overlap(await boxOf(ada), await boxOf(bea))).toBe(false);
    }
    const shots: Buffer[] = [];
    for (const [name, screen] of [
      ["Ada", page],
      ["Bea", guest],
    ] as const) {
      await setVisibility(screen.locator(".tl-container"), "hidden");
      const shot = await shoot(tray(screen));
      await testInfo.attach(`tray-${name}.png`, { body: shot, contentType: "image/png" });
      shots.push(shot);
      await setVisibility(screen.locator(".tl-container"), "");
    }
    expect(shots[0]!.equals(shots[1]!), "both screens show the same tray").toBe(true);

    const original = playerToast(guest, "Ada");
    const labels = await dieLabels(original);
    await resting(guest, 20).press("Enter");
    for (const screen of [page, guest]) {
      const newResult = toast(screen).filter({
        has: screen.getByRole("img", { name: /^d20:/u }),
        hasText: "Bea",
      });
      await expect(newResult).toBeVisible();
      expect(await dieLabels(playerToast(screen, "Ada"))).toEqual(labels);
      await expect(resting(screen, 20)).toHaveCount(1);
      await expect(resting(screen, 8)).toHaveCount(1);
      await expect(resting(screen, 6)).toHaveCount(1);
      await expect(diceCanvas(screen)).toHaveCount(1);
    }

    await playerToast(page, "Ada").click();
    await expect(playerToast(page, "Ada")).toHaveCount(0);
    await expect(resting(page, 20)).toBeVisible();
    await expect(toast(guest)).toHaveCount(3);
    await expectNoCspViolations(page);
  } finally {
    await guest.context().close();
  }
});

test("after one die is dismissed the other die and toast still expire after a minute", async ({
  page,
}) => {
  await page.clock.install();
  await startBoard(page);
  await roll(page, [6, 6]);
  await expect(toast(page)).toBeVisible();
  const dice = resting(page, 6);
  await expect(dice).toHaveCount(2);
  await dragToTrash(page, dice.first());
  await page.mouse.up();
  await expect(dice).toHaveCount(1);

  await page.clock.fastForward(45_000);
  await expect(dice).toHaveCount(1);
  await expect(toast(page)).toBeVisible();
  await page.clock.fastForward(16_000);
  await expect(dice).toHaveCount(0);
  await expect(toast(page)).toHaveCount(0);
  await expect(tray(page)).toHaveCount(0);
});

test("with reduced motion the toast shows at once and no 3D code is fetched", async ({
  browser,
  page,
}) => {
  const boardUrl = await startBoard(page);
  const guest = await guestOn(browser, boardUrl, { reducedMotion: "reduce" });
  const fetched: string[] = [];
  guest.on("request", (request) => fetched.push(request.url()));
  // WARNING: Wait past the idle warm-up so an unintended dice download would be observed.
  await guest.waitForTimeout(6000);

  await roll(page, [6, 6]);
  await expect(toast(guest)).toBeVisible();
  await expect(toast(guest)).toContainText("Ada");
  await expect(tray(guest)).toHaveCount(0);
  expect(fetched.filter((url) => url.includes("dice-scene"))).toEqual([]);
  await guest.context().close();
});

test("a lost connection is said below the top row, clear of the toast and the menus", async ({
  browser,
  page,
}) => {
  const boardUrl = await startBoard(page);
  const context = await browser.newContext({ ...PHONE, reducedMotion: "reduce" });
  let cut = false;
  const sockets: { close: () => Promise<void> }[] = [];
  await context.routeWebSocket(/\/connect/u, async (socket) => {
    if (cut) {
      await socket.close();
      return;
    }
    socket.connectToServer();
    sockets.push(socket);
  });
  const guest = await context.newPage();
  await collectCspViolations(guest);
  await guest.goto(boardUrl);
  await joinAs(guest, "Bea");
  await roll(page, [6]);
  await expect(toast(guest)).toBeVisible();

  cut = true;
  await Promise.all(sockets.map(async (socket) => socket.close()));
  const banner = guest.getByRole("status").filter({ hasText: "Reconnecting…" });
  await expect(banner).toBeVisible();
  const said = await boxOf(banner);
  for (const other of [toast(guest), menuZone(guest)]) {
    const box = await boxOf(other);
    expect(said.y).toBeGreaterThanOrEqual(box.y + box.height);
  }
  await expectNoCspViolations(guest);
  await context.close();
});

test("without WebGL2 the toast carries the result, and says so once", async ({ browser, page }) => {
  const boardUrl = await startBoard(page);
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(
      this: HTMLCanvasElement,
      kind: string,
      ...rest: unknown[]
    ) {
      return kind === "webgl2" ? null : Reflect.apply(original, this, [kind, ...rest]);
    } as typeof original;
  });
  const guest = await context.newPage();
  const errors: string[] = [];
  guest.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await guest.goto(boardUrl);
  await joinAs(guest, "Bea");

  await roll(page, [20]);
  await expect(toast(guest)).toContainText("Ada");
  await toast(guest).click();
  await roll(page, [8]);
  await expect(toast(guest)).toContainText("Ada");
  await expect(tray(guest)).toHaveCount(0);
  expect(errors.filter((text) => text.includes("3D dice unavailable"))).toHaveLength(1);
  await context.close();
});

test("the tray comes back after a lost context and follows a resize", async ({ page }) => {
  await startBoard(page);
  await roll(page, [6, 20]);
  await expect(toast(page)).toBeVisible();
  const settled = await shoot(tray(page));

  await diceCanvas(page).evaluate(async (canvas: HTMLCanvasElement) => {
    const lose = canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
    const restored = new Promise((resolve) => {
      canvas.addEventListener("webglcontextrestored", resolve, { once: true });
    });
    lose.loseContext();
    await new Promise((resolve) => {
      canvas.addEventListener("webglcontextlost", resolve, { once: true });
    });
    // WARNING: WebGL permits restoring a context only after the loss event has reached every listener. Restore after dispatch returns.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    lose.restoreContext();
    await restored;
  });
  await expect
    .poll(async () => shows(tray(page), settled), { message: "the same dice are drawn again" })
    .toBe(true);

  await page.setViewportSize({ height: 600, width: 500 });
  await expect
    .poll(async () =>
      diceCanvas(page).evaluate(
        (canvas: HTMLCanvasElement) =>
          canvas.width === Math.round(canvas.clientWidth * devicePixelRatio) &&
          canvas.height === Math.round(canvas.clientHeight * devicePixelRatio) &&
          canvas.clientWidth === 500,
      ),
    )
    .toBe(true);
  expect(await shows(tray(page), settled)).toBe(false);
  await expectNoCspViolations(page);
});

test("the toast centres on desktop and keeps clear of the top row on phones", async ({
  browser,
  page,
}) => {
  const boardUrl = await startBoard(page);
  const screens = [
    ["phone-360", { ...PHONE, viewport: { height: 740, width: 360 } }],
    ["phone-390", { ...PHONE, viewport: { height: 844, width: 390 } }],
    ["phone-430", { ...PHONE, viewport: { height: 932, width: 430 } }],
    ["desktop", devices["Desktop Chrome"]],
  ] as const;
  for (const [name, device] of screens) {
    const screen = await guestOn(browser, boardUrl, {
      ...device,
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
    });
    const pageMenu = screen.getByTestId("page-menu.button");
    await expect(pageMenu).toBeVisible();
    const atRest = await boxOf(menuZone(screen));
    await roll(screen, [20, 6]);
    await expect(toast(screen)).toBeVisible();
    const box = await (name === "desktop" ? expectInMenuRow(screen) : expectClearOfTopRow(screen));
    if (name === "desktop") {
      expect(box.x + box.width / 2).toBeCloseTo(screen.viewportSize()!.width / 2, 0);
    }
    expect(await boxOf(menuZone(screen))).toEqual(atRest);
    for (const control of await screen.locator(".tlui-layout__top__right > *").all()) {
      expect(overlap(box, await boxOf(control))).toBe(false);
    }
    await reviewShot(screen, `toast-pages-${name}`);
    await pageMenu.click();
    const list = screen.getByTestId("page-menu.list");
    await expect(list).toBeVisible();
    await reviewShot(screen, `toast-pages-${name}-menu`);
    await expectNoCspViolations(screen);
    await screen.context().close();
  }
});

test("the toast gives its row to the dice before the roller's name", async ({ browser, page }) => {
  const boardUrl = await startBoard(page);
  const pools = {
    3: [20, 6, 8],
    7: [4, 6, 8, 10, 12, 20, 100],
    20: [20, 20, 20, 20, 6, 6, 6, 6, 8, 8, 8, 8, 10, 10, 12, 12, 4, 4, 100, 100],
  };
  for (const width of [360, 390, 430]) {
    const screen = await guestOn(browser, boardUrl, {
      ...PHONE,
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      viewport: { height: 844, width },
    });
    let id = 0;
    await screen.route("**/roll", async (route) => {
      const notation = legacyNotation(route.request().postDataJSON().expression);
      if (!notation) throw new Error("Expected dice notation");
      await route.fulfill({
        json: {
          id: ++id,
          at: Date.now(),
          sub: "layout-guest",
          name: "Bea",
          seed: id,
          dice: notationPool(notation).map((sides) => ({ sides, value: sides })),
        },
      });
    });
    for (const [count, pool] of Object.entries(pools)) {
      const dice = await openSheet(screen, "Dice");
      const clear = dice.getByRole("button", { name: "Clear" });
      if (await clear.isVisible()) await clear.click();
      await closeSheet(screen, "Dice");
      await roll(screen, pool);
      await expect(toast(screen).getByRole("img")).toHaveCount(pool.length);
      const box = await expectClearOfTopRow(screen);
      const dies = await toast(screen)
        .getByRole("img")
        .evaluateAll((all) =>
          all.map((die) => {
            const { left, right, top } = die.getBoundingClientRect();
            return { left, right, top };
          }),
        );
      expect(new Set(dies.map((die) => die.top)).size, "one row").toBe(1);
      const sum = await boxOf(toast(screen).getByText(/^\d+$/u).last());
      expect(sum.x + sum.width).toBeLessThanOrEqual(box.x + box.width);
      const row = await boxOf(toast(screen).getByRole("img").first().locator(".."));
      const allFit = dies.every(
        (die) => die.left >= row.x - 0.5 && die.right <= row.x + row.width + 0.5,
      );
      const named = (await toast(screen).textContent())!.includes("Bea");
      if (named) expect(allFit, `${count} dice at ${width} px fit beside the name`).toBe(true);
      if (count === "3") expect(named, `the name beside 3 dice at ${width} px`).toBe(true);
      if (count === "20") expect(named, `no name beside 20 dice at ${width} px`).toBe(false);
      await reviewShot(screen, `toast2-${width}-${count}`);
      await toast(screen).click();
      await expect(toast(screen)).toHaveCount(0);
    }
    await screen.context().close();
  }
});

test("late room events converge and a sleeping tray schedules no animation frames", async ({
  browser,
  page,
}) => {
  const held: (() => void)[] = [];
  const delayed = Promise.withResolvers<null>();
  let delay = true;
  await page.routeWebSocket(/\/connect/u, (socket) => {
    const room = socket.connectToServer();
    room.onMessage((message) => {
      const data = String(message);
      if (
        delay &&
        (data.includes('"type":"throw"') || data.includes('"type":"roll"')) &&
        data.includes('"name":"Bea"')
      ) {
        held.push(() => socket.send(message));
        delayed.resolve(null);
      } else socket.send(message);
    });
  });
  const url = await startBoard(page);
  const guest = await guestOn(browser, url);
  try {
    await roll(guest, [6]);
    await delayed.promise;
    await roll(page, [20]);
    await expect(tray(page).getByRole("button", { name: "Roll d20 again" })).toBeVisible();
    delay = false;
    for (const deliver of held) deliver();
    for (const screen of [page, guest])
      await expect(tray(screen).locator("[data-die-object]")).toHaveCount(2);
    for (const sides of [6, 20]) {
      const byName = { name: `Roll d${sides} again`, exact: true };
      const ownerDie = await boxOf(tray(page).getByRole("button", byName));
      expect(await boxOf(tray(guest).getByRole("button", byName))).toEqual(ownerDie);
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    const sceneRan = async () =>
      (await cdp.send("Profiler.takePreciseCoverage")).result.some(
        (script) =>
          script.url.includes("/dice-scene-") &&
          script.functions.some((fn) => fn.ranges.some((range) => range.count > 0)),
      );
    await sceneRan();
    await page.waitForTimeout(350);
    expect(await sceneRan()).toBe(false);
    await roll(guest, [8]);
    await expect(tray(page).locator("[data-die-object]")).toHaveCount(3);
    expect(await sceneRan()).toBe(true);
    await cdp.detach();
  } finally {
    await guest.context().close();
  }
});
