import { expect, test, type Locator, type Page } from "@playwright/test";

import { STANDALONE } from "../ports";
import {
  browseGizmos,
  collectCspViolations,
  expectNoCspViolations,
  joinAs,
  openGallery,
  PHONE,
  reachEditor,
  reviewShot,
  signInAs,
} from "./helpers";

async function dragByTouch(page: Page, handle: Locator, target: Locator) {
  const start = (await handle.boundingBox())!;
  const end = (await target.boundingBox())!;
  const finger = await page.context().newCDPSession(page);
  try {
    await finger.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: start.x + start.width / 2, y: start.y + start.height / 2 }],
    });
    await finger.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: end.x + end.width / 2, y: end.y + end.height / 2 }],
    });
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await finger.detach();
  }
}

async function installPracticePiece(page: Page, name: string) {
  await page.goto(STANDALONE + "/dev/gizmos/?empty&lang=en");
  const market = page.getByRole("dialog", { name: "Gizmo marketplace" });
  await market.getByRole("button", { name: "Install " + name, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  await drawer.getByRole("button", { name, exact: true }).press("Enter");
  await expect(drawer).toBeHidden();
}

for (const viewport of [
  { width: 1190, height: 760 },
  { width: 390, height: 820 },
]) {
  test(`Gizmos work at the practice table without a board at ${viewport.width}px`, async ({
    page,
  }) => {
    const roomRequests: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/(?:api|rooms)\//u.test(path)) roomRequests.push(path);
    });
    const wide = viewport.width > 760;
    await page.emulateMedia({ reducedMotion: wide ? "no-preference" : "reduce" });
    await page.setViewportSize(viewport);
    await page.goto(`${STANDALONE}/dev/gizmos/?lang=en`);

    const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
    await expect(page.getByRole("button", { name: "Gizmos", exact: true })).toHaveAttribute(
      "aria-expanded",
      String(wide),
    );
    const tracker = page.locator("[data-spotlight-rail]");
    const stack = page.locator("[data-deck-stack]");
    await expect(tracker).toBeInViewport({ ratio: 0.99 });
    await expect(stack).toBeInViewport({ ratio: 0.99 });
    const button = page.getByRole("button", { name: "Explosion button", exact: true });
    if (wide) await drawer.getByRole("button", { name: "Close" }).click();
    await expect(button).toBeInViewport({ ratio: 0.99 });
    const burst = page.locator("[data-gizmo-burst]");
    await burst.locator("img").evaluate((image: HTMLImageElement) => image.decode());
    const playback = burst.evaluate(
      (layer) =>
        new Promise<number>((resolve) => {
          const sample = () => {
            const animation = layer.querySelector("img")?.getAnimations()[0];
            if (animation?.effect instanceof KeyframeEffect)
              resolve(animation.effect.getKeyframes().length);
            else requestAnimationFrame(sample);
          };
          sample();
        }),
    );
    await button.press("Space");
    expect(await playback).toBe(wide ? 25 : 2);
    await expect(button).toHaveAttribute("data-hits", "1");
    await expect
      .poll(() =>
        page
          .locator(".tl-canvas")
          .evaluate((canvas) =>
            canvas
              .getAnimations()
              .some((animation) => animation.id === "little-table:gizmo-spring"),
          ),
      )
      .toBe(wide);
    const marker = tracker.getByRole("button", { name: "Move spotlight marker" });
    await expect(tracker.getByRole("button", { name: "Spotlight Ash" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await marker.press("ArrowDown");
    await expect(tracker.getByRole("button", { name: "Spotlight Rowan" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await stack.getByRole("button", { name: "Draw a card" }).click();
    await expect(page.locator("[data-deck-card]")).toBeVisible();

    await page.getByRole("button", { name: "Gizmos", exact: true }).click();
    await drawer.getByRole("button", { name: "Spotlight rail", exact: true }).press("Enter");
    await expect(tracker).toHaveCount(2);
    await expect(drawer).toBeHidden();
    expect(roomRequests).toEqual([]);
    await page.getByRole("link", { name: "Research notes" }).click();
    await expect(page).toHaveTitle("Gizmos · Little Table research");
  });
}

test.describe("phone touch input", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE.viewport });

  test("tapping Boom in Hand mode shakes the board and loads the explosion sound", async ({
    page,
  }) => {
    await collectCspViolations(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${STANDALONE}/dev/gizmos/?lang=en`);

    const boom = page.getByRole("button", { name: "Explosion button", exact: true });
    await expect(boom).toBeInViewport({ ratio: 1, timeout: 30_000 });
    await reachEditor(page);
    await page.evaluate(() => {
      globalThis.__editor.setCurrentTool("hand");
    });

    await page.evaluate(() => {
      const { play } = HTMLMediaElement.prototype;
      HTMLMediaElement.prototype.play = function () {
        this.addEventListener(
          "playing",
          () => (document.body.dataset.soundPlayed = this.currentSrc),
          {
            once: true,
          },
        );
        return play.call(this);
      };
    });
    const sound = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith("/gizmos/explosion/explosion-fx.mp3"),
    );
    await boom.tap();

    await expect(boom).toHaveAttribute("data-hits", "1");
    await expect
      .poll(() =>
        page
          .locator(".tl-canvas")
          .evaluate((canvas) =>
            canvas
              .getAnimations()
              .some((animation) => animation.id === "little-table:gizmo-spring"),
          ),
      )
      .toBe(true);
    const audio = await sound;
    expect(audio.ok()).toBe(true);
    await expect(page.locator("body")).toHaveAttribute("data-sound-played", audio.url());
    await expectNoCspViolations(page);
  });
});

test("a workshop button can shake without requesting an explosion sound", async ({ page }) => {
  const audio: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "media") audio.push(r.url());
  });
  await page.route("**/gizmos/explosion/gizmo.json", async (route) => {
    const file = await route.fetch();
    const { sound: _sound, ...manifest } = await file.json();
    await route.fulfill({ json: { ...manifest, effect: "shake" } });
  });
  await page.setViewportSize({ width: 650, height: 690 });
  await page.goto(STANDALONE + "/dev/gizmos/?lang=en");
  const button = page.getByRole("button", { name: "Explosion button", exact: true });
  await button.click();
  await expect(button).toHaveAttribute("data-hits", "1");
  expect(
    await page.locator(".tl-canvas").evaluate((canvas) => canvas.getAnimations().length),
  ).toBeGreaterThan(0);
  expect(audio).toEqual([]);
});

test("a workshop button without a shake capability keeps the table still", async ({ page }) => {
  await page.route("**/gizmos/explosion/gizmo.json", async (route) => {
    const packageFile = await route.fetch();
    const {
      effect: _effect,
      sound: _sound,
      pressWhilePanning: _panning,
      ...manifest
    } = await packageFile.json();
    await route.fulfill({ json: { ...manifest, name: { en: "Bell", pl: "Dzwonek" } } });
  });
  await page.setViewportSize({ width: 650, height: 690 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`${STANDALONE}/dev/gizmos/?lang=en`);
  const bell = page.getByRole("button", { name: "Bell" });
  await bell.click();
  await expect(bell).toHaveAttribute("data-hits", "1");
  expect(await page.locator(".tl-canvas").evaluate((el) => el.getAnimations().length)).toBe(0);
});

for (const input of ["mouse", "touch"] as const) {
  test(`a ${input} drag carries a drawer piece to the release point`, async ({ page }) => {
    const phone = input === "touch";
    await page.setViewportSize(phone ? { width: 390, height: 700 } : { width: 1190, height: 760 });
    await page.goto(STANDALONE + "/dev/gizmos/?empty&lang=en");
    const market = page.getByRole("dialog", { name: "Gizmo marketplace" });
    const listing = market.getByRole("article", { name: "Spotlight rail", exact: true });
    await expect(listing.getByRole("button")).toHaveCount(1);
    await listing.getByRole("button", { name: "Install Spotlight rail" }).click();
    const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
    const piece = drawer.getByRole("button", { name: "Spotlight rail", exact: true });
    await expect(piece).toBeFocused();
    const tile = (await piece.boundingBox())!;
    const start = { x: tile.x + tile.width / 2, y: tile.y + tile.height / 2 };
    const end = phone ? { x: 222, y: 188 } : { x: 870, y: 295 };
    const carried = page.locator("[data-gizmo-carry]");
    const rail = page.locator("[data-spotlight-rail]");
    if (phone) {
      const finger = await page.context().newCDPSession(page);
      try {
        await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
        await expect(carried).toBeVisible();
        await expect(drawer).toHaveCSS("opacity", "1");
        await finger.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
        await expect(carried).toHaveCount(0);
        await expect(rail).toHaveCount(0);
        await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
        await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } finally {
        await finger.detach();
      }
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 24, start.y, { steps: 3 });
      await expect(carried).toBeVisible();
      await expect(drawer).toHaveCSS("opacity", "1");
      await page.mouse.up();
      await expect(carried).toHaveCount(0);
      await expect(rail).toHaveCount(0);
      await page.mouse.move(start.x, start.y);
      const nextPress = await page.evaluateHandle(() => ({
        id: new Promise<number>((resolve) =>
          globalThis.addEventListener("pointerdown", (event) => resolve(event.pointerId), {
            once: true,
          }),
        ),
      }));
      await page.mouse.down();
      const id = await nextPress.evaluate((press) => press.id);
      await nextPress.dispose();
      // WARNING: WebKit sends some captured touch moves to the element under the finger.
      await page.getByTestId("canvas").dispatchEvent("pointermove", {
        pointerId: id,
        clientX: end.x,
        clientY: end.y,
        buttons: 1,
      });
      await expect(carried).toHaveCSS("left", end.x + "px");
      const mouse = await page.context().newCDPSession(page);
      try {
        await mouse.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          button: "left",
          x: end.x,
          y: end.y,
          clickCount: 1,
        });
      } finally {
        await mouse.detach();
      }
    }
    await expect(drawer).toBeHidden();
    await expect(rail).toHaveCount(1);
    const bounds = (await rail.boundingBox())!;
    expect(Math.abs(bounds.x + bounds.width / 2 - end.x)).toBeLessThan(3);
    expect(Math.abs(bounds.y + bounds.height / 2 - end.y)).toBeLessThan(3);
  });
}

test("practice installs a marketplace piece and brings its drawer button into view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto(STANDALONE + "/dev/gizmos/?empty&lang=en");
  const market = page.getByRole("dialog", { name: "Gizmo marketplace" });
  for (const name of ["Tarot deck", "Explosion button"]) {
    await market.getByRole("button", { name: "Install " + name }).click();
    await browseGizmos(page);
  }
  const listing = market.getByRole("article", { name: "Spotlight rail", exact: true });
  await expect(listing.getByRole("link", { name: "View code" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\//u,
  );
  await listing.getByRole("button", { name: "Install Spotlight rail" }).click();
  const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  const placed = drawer.getByRole("button", { name: "Spotlight rail", exact: true });
  await expect(market).toBeHidden();
  await expect(placed).toBeInViewport({ ratio: 0.98 });
  await expect(placed).toBeFocused();
  await expect
    .poll(() =>
      drawer.locator("[data-gizmo-compartment]").evaluate((compartment) => compartment.scrollTop),
    )
    .toBeGreaterThan(0);
  await browseGizmos(page);
  await expect(listing.getByText("Installed", { exact: true })).toBeVisible();
  await market.getByRole("button", { name: "Back", exact: true }).click();
  await placed.press("Enter");
  await expect(drawer).toBeHidden();
  const rail = page.locator("[data-spotlight-rail]");
  const names = rail.getByRole("textbox", { name: "Participant name" });
  await expect(names).toHaveCount(2);
  await names.nth(1).fill("Nia");
  await names.nth(1).press("Enter");
  await expect(rail.getByRole("button", { name: "Spotlight Ash" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dragByTouch(
    page,
    rail.getByRole("button", { name: "Move spotlight marker" }),
    names.nth(1),
  );
  await expect(rail.getByRole("button", { name: "Spotlight Nia" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(rail.getByRole("button", { name: "Spotlight Ash" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  const grip = rail.getByRole("button", { name: "Reorder Nia" });
  await dragByTouch(page, grip, names.first());
  await expect(names.first()).toHaveValue("Nia");
  await expect(rail.getByRole("button", { name: "Spotlight Nia" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await grip.press("ArrowDown");
  await expect(names.last()).toHaveValue("Nia");
});

test("a Spotlight slider accepts an arrow and stays attached through grouping", async ({
  page,
}) => {
  await installPracticePiece(page, "Spotlight sliders");
  const slider = page.getByRole("slider", { name: "Level for Ash" });
  const bounds = (await slider.boundingBox())!;
  await reachEditor(page);
  await page.evaluate(() => {
    const editor = globalThis.__editor;
    editor.selectNone().setCurrentTool("arrow");
  });
  const x = bounds.x + bounds.width * 0.5;
  const y = bounds.y + bounds.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 240, y + 80, { steps: 12 });
  await page.mouse.up();
  await expect(slider).toHaveValue("0");
  const result = await page.evaluate(() => {
    const editor = globalThis.__editor;
    const arrow = editor.getCurrentPageShapes().find((piece) => piece.type === "arrow")!;
    const target = editor.getCurrentPageShapes().find((piece) => piece.meta.gizmo)!;
    const follows = () =>
      editor.getBindingsFromShape(arrow, "arrow").some((binding) => binding.toId === target.id);
    const initiallyBound = follows();
    editor.setCurrentTool("select").createShape({ type: "note", x: target.x, y: target.y + 240 });
    const note = editor.getCurrentPageShapes().find((piece) => piece.type === "note")!;
    editor.groupShapes([target.id, note.id]);
    const group = editor.getOnlySelectedShape()!;
    const before = editor.getShapePageBounds(target.id)!.x;
    editor.updateShape({ id: group.id, type: group.type, x: group.x + 96 });
    const distance = editor.getShapePageBounds(target.id)!.x - before;
    editor.ungroupShapes([group.id]);
    return { initiallyBound, distance, stillBound: follows(), group: group.type };
  });
  expect(result).toEqual({ initiallyBound: true, distance: 96, stillBound: true, group: "group" });
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("10");
});

test("each Spotlight slider keeps its own level and participant name", async ({ page }) => {
  await installPracticePiece(page, "Spotlight sliders");
  const sliders = page.locator("[data-spotlight-sliders]");
  const ash = sliders.getByRole("slider", { name: "Level for Ash" });
  const rowan = sliders.getByRole("slider", { name: "Level for Rowan" });
  await expect(ash).toHaveAttribute("min", "0");
  await expect(ash).toHaveAttribute("max", "100");
  await expect(rowan).toHaveValue("0");
  const first = (await ash.boundingBox())!;
  const second = (await rowan.boundingBox())!;
  expect(first.width).toBeGreaterThan(first.height);
  expect(second.y).toBeGreaterThan(first.y + first.height);
  await ash.press("End");
  await expect(ash).toHaveValue("100");
  await ash.press("ArrowDown");
  await expect(ash).toHaveValue("90");
  await expect(rowan).toHaveValue("0");
  await rowan.press("ArrowUp");
  const participant = sliders.getByRole("textbox", { name: "Participant name" }).nth(1);
  await participant.fill("Nia");
  await participant.press("Enter");
  const renamed = sliders.getByRole("slider", { name: "Level for Nia" });
  await expect(renamed).toHaveValue("10");
  await renamed.press("Home");
  await expect(renamed).toHaveValue("0");
  await expect(ash).toHaveValue("90");
});

test("reordering initiative portraits preserves the active character and changes the next turn", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await installPracticePiece(page, "Initiative tracker");
  const initiative = page.locator("[data-initiative-rail]");
  const ash = initiative.getByRole("button", { name: "Turn for Ash" });
  const rowan = initiative.getByRole("button", { name: "Turn for Rowan" });
  await expect(ash).toHaveAttribute("aria-current", "true");
  await initiative.getByRole("button", { name: "Add character" }).click();
  const third = initiative.getByRole("button", { name: "Turn for Character 3" });
  await expect(third).toBeVisible();
  await dragByTouch(page, ash, rowan);
  const portraits = initiative.locator("[data-portrait]");
  await expect(portraits.nth(0)).toHaveAccessibleName("Turn for Rowan");
  await expect(portraits.nth(1)).toHaveAccessibleName("Turn for Ash");
  await expect(ash).toHaveAttribute("aria-current", "true");
  const advance = initiative.getByRole("button", { name: "Next turn" });
  await advance.click();
  await expect(third).toHaveAttribute("aria-current", "true");
  await advance.click();
  await expect(rowan).toHaveAttribute("aria-current", "true");
});

test("a participant can reorder shared initiative and the next turn survives a reload", async ({
  page,
  browser,
}) => {
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Mira");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  const board = page.url();
  const market = await openGallery(page, "Gizmo marketplace");
  const installing = page.waitForResponse(
    (reply) =>
      reply.request().method() === "POST" &&
      /\/rooms\/[\w-]+\/gizmos$/u.test(new URL(reply.url()).pathname),
  );
  await market.getByRole("button", { name: "Install Initiative tracker" }).click();
  const installed = await installing;
  expect(installed.ok()).toBe(true);
  const room = new URL(installed.url()).pathname.replace(/\/gizmos$/u, "");
  const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  await drawer.getByRole("button", { name: "Initiative tracker", exact: true }).press("Enter");
  const initiative = page.locator("[data-initiative-rail]");
  await expect(initiative.getByRole("button", { name: "Turn for Mira" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page.getByRole("button", { name: /^Select\b/u }).click();
  await initiative.getByRole("button", { name: "Add character" }).click();

  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await guest.goto(board);
    await joinAs(guest, "Robin");
    await guest.getByRole("button", { name: /^Select\b/u }).click();
    const guestRail = guest.locator("[data-initiative-rail]");
    await expect(guestRail.getByRole("button", { name: "Turn for Character 2" })).toBeVisible();
    await guestRail.getByRole("button", { name: "Turn for Mira" }).press("ArrowRight");

    async function expectSharedLine(current: string) {
      for (const rail of [initiative, guestRail]) {
        const portraits = rail.locator("[data-portrait]");
        await expect(portraits).toHaveCount(2);
        await expect(portraits.nth(0)).toHaveAccessibleName("Turn for Character 2");
        await expect(portraits.nth(1)).toHaveAccessibleName("Turn for Mira");
        await expect(rail.locator('[data-portrait][aria-current="true"]')).toHaveAccessibleName(
          "Turn for " + current,
        );
      }
    }

    await expectSharedLine("Mira");
    await guestRail.getByRole("button", { name: "Next turn" }).click();
    await expectSharedLine("Character 2");
    await Promise.all([page.reload(), guest.reload()]);
    await expectSharedLine("Character 2");
    for (const rail of [initiative, guestRail]) {
      const images = rail.locator("[data-portrait] img");
      await expect(images).toHaveCount(2);
      for (const [index, file] of ["pentacles-14", "cups-11"].entries()) {
        const image = images.nth(index);
        await expect(image).toHaveAttribute(
          "src",
          new RegExp(`^${room}/gizmo-assets/[a-f0-9]{64}/${file}\\.webp$`, "u"),
        );
        expect(
          await image.evaluate(async (img: HTMLImageElement) => {
            await img.decode();
            return img.naturalWidth * img.naturalHeight;
          }),
        ).toBeGreaterThan(0);
      }
    }
  } finally {
    await context.close();
  }
});

test("requests survive the owner's absence, merge across players, and install once approved", async ({
  page,
  browser,
}) => {
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Marketplace owner");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  const board = page.url();
  await page.goto(STANDALONE + "/boards");
  const first = await browser.newContext();
  const second = await browser.newContext();
  try {
    const player = await first.newPage();
    const friend = await second.newPage();
    for (const [tab, name] of [
      [player, "Mira"],
      [friend, "Sam"],
    ] as const) {
      await tab.goto(board);
      await joinAs(tab, name);
      const market = await openGallery(tab, "Gizmo marketplace");
      const listing = market.getByRole("article", { name: "Explosion button", exact: true });
      await listing.getByRole("button", { name: "Request Explosion button" }).click();
      await expect(listing.getByText("Requested", { exact: true })).toBeVisible();
    }
    await friend
      .getByRole("dialog", { name: "Gizmo marketplace" })
      .getByRole("button", { name: "Close" })
      .click();
    await player.reload();
    const market = await openGallery(player, "Gizmo marketplace");
    const listing = market.getByRole("article", { name: "Explosion button", exact: true });
    await expect(listing.getByText("Requested", { exact: true })).toBeVisible();
    await expect(listing.getByRole("button", { name: "Request Explosion button" })).toHaveCount(0);
    await page.goto(board);
    const inbox = page.getByRole("dialog", { name: "Review Gizmo request" });
    await expect(
      inbox.getByRole("heading", { name: "Explosion button", exact: true }),
    ).toBeVisible();
    await expect(inbox).toContainText("Mira");
    await expect(inbox).toContainText("Sam");
    await expect(inbox.getByRole("link")).toHaveAttribute("href", /^https:\/\/github\.com\//u);
    await page.route("**/rooms/*/gizmos", (route) => route.fulfill({ status: 503 }));
    await inbox.getByRole("button", { name: "Install", exact: true }).click();
    await expect(inbox).toBeHidden();
    const installed = page.getByRole("dialog", { name: "Gizmo gallery" });
    await expect(
      installed.getByText("Couldn’t load the gallery. Reopen it to retry."),
    ).toBeVisible();
    await page.unroute("**/rooms/*/gizmos");
    await installed.getByRole("button", { name: "Close" }).click();
    const drawer = player.getByRole("dialog", { name: "Gizmo gallery" });
    const explosion = drawer.getByRole("button", { name: "Explosion button", exact: true });
    await expect(explosion).toBeVisible();
    await expect(friend.getByRole("dialog", { name: "Gizmo gallery" })).toBeHidden();
    const canvas = player.getByTestId("canvas").first();
    const bounds = (await canvas.boundingBox())!;
    await explosion.dragTo(canvas, {
      targetPosition: { x: bounds.width * 0.72, y: bounds.height * 0.45 },
    });
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("button", { name: "Explosion button", exact: true })).toHaveCount(
      1,
    );
    await page.reload();
    await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
    await expect(inbox).toHaveCount(0);
    const ownerDrawer = await openGallery(page);
    await expect(
      ownerDrawer.getByRole("button", { name: "Explosion button", exact: true }),
    ).toHaveCount(1);

    await openGallery(player);
    await browseGizmos(player);
    const folder = "https://github.com/example/gizmos/tree/main/gizmos/spotlight";
    const manifest = "https://github.com/example/gizmos/blob/main/gizmos/spotlight/gizmo.json";
    await market.getByRole("textbox", { name: /GitHub/ }).fill(folder);
    await market.getByRole("button", { name: "Request", exact: true }).click();
    const custom = market.locator("[data-gizmo-custom-status]");
    await expect(custom.getByRole("link")).toHaveAttribute("href", manifest);
    await expect(custom.getByText("Requested", { exact: true })).toBeVisible();
    await expect(inbox.getByRole("heading", { name: "spotlight", exact: true })).toBeVisible();
    await expect(inbox).toContainText("example/gizmos");
    await expect(inbox).toContainText("main/gizmos/spotlight/gizmo.json");
    await expect(inbox.getByRole("link", { name: "View code" })).toHaveAttribute("href", manifest);
    await inbox.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(inbox).toBeHidden();
    await expect(custom.getByText("Declined", { exact: true })).toBeVisible();
    await player.reload();
    await openGallery(player);
    await browseGizmos(player);
    await expect(custom.getByText("Declined", { exact: true })).toBeVisible();
    await expect(
      ownerDrawer.getByRole("button", { name: "Spotlight tracker", exact: true }),
    ).toHaveCount(0);
  } finally {
    await first.close();
    await second.close();
  }
});

test("a participant runs a forked PsychoScript round rule and both players rejoin it", async ({
  page,
  browser,
}) => {
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Iris");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  const board = page.url();
  const market = await openGallery(page, "Gizmo marketplace");
  await market
    .getByRole("textbox", { name: /GitHub/ })
    .fill("https://github.com/example/gizmos/tree/main/gizmos/round-counter");
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  await drawer.getByRole("button", { name: "Round counter", exact: true }).press("Enter");
  const ownerButton = page.getByRole("button", { name: /^Round counter · Advance round / });
  await expect(ownerButton).toHaveAttribute("data-round", "1");
  await reviewShot(page, "round-counter-placed");

  const context = await browser.newContext({ hasTouch: true });
  try {
    const guest = await context.newPage();
    await guest.goto(board);
    await joinAs(guest, "Robin");
    const guestButton = guest.getByRole("button", { name: /^Round counter · Advance round / });
    await reachEditor(guest);
    await guest.evaluate(() => {
      globalThis.__editor.setCurrentTool("hand");
    });
    await guestButton.tap();
    await expect
      .poll(() =>
        guest
          .locator(".tl-canvas")
          .evaluate((canvas) =>
            canvas
              .getAnimations()
              .some((animation) => animation.id === "little-table:gizmo-spring"),
          ),
      )
      .toBe(true);
    await expect(ownerButton).toHaveAttribute("data-round", "3");
    await expect(guestButton).toHaveAttribute("data-round", "3");
    await reviewShot(guest, "round-counter-advanced");
    await Promise.all([page.reload(), guest.reload()]);
    await expect(ownerButton).toHaveAttribute("data-round", "3");
    await expect(guestButton).toHaveAttribute("data-round", "3");
  } finally {
    await context.close();
  }
});

const watch = (tab: Page) =>
  tab.frameLocator('iframe[title="Camp watch"]').frameLocator('iframe[title="Gizmo"]');

test("an external HTML Gizmo renders its own controls and persists a guest's choice", async ({
  page,
  browser,
}) => {
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Camp owner");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  const board = page.url();
  await reviewShot(page, "artifact-empty-board");
  const market = await openGallery(page, "Gizmo marketplace");
  await market
    .getByRole("textbox", { name: /GitHub/ })
    .fill("https://github.com/example/gizmos/tree/main/gizmos/camp-watch");
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  const tile = drawer.getByRole("button", { name: "Camp watch", exact: true });
  await expect(tile).toBeFocused();
  const dimensions = await tile.locator("img").evaluate(async (preview: HTMLImageElement) => {
    await preview.decode();
    return [preview.naturalWidth, preview.naturalHeight];
  });
  expect(dimensions).toEqual([400, 190]);
  await reviewShot(page, "artifact-installed");
  await tile.press("Enter");
  await expect(watch(page).getByRole("button", { name: "Dusk" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await reviewShot(page, "artifact-placed");
  const guestContext = await browser.newContext();
  try {
    const guest = await guestContext.newPage();
    await guest.goto(board);
    await joinAs(guest, "Morgan");
    await guest.getByRole("button", { name: /^Select\b/u }).click();
    await watch(guest).getByRole("button", { name: "Midnight" }).click();
    await expect(watch(page).getByRole("button", { name: "Midnight" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await Promise.all([page.reload(), guest.reload()]);
    for (const tab of [guest, page])
      await expect(watch(tab).getByRole("button", { name: "Midnight" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    await reviewShot(guest, "artifact-shared");
    await openGallery(guest);
    await expect(guest.getByRole("button", { name: "Uninstall Camp watch" })).toHaveCount(0);
    await guest
      .getByRole("dialog", { name: "Gizmo gallery" })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await openGallery(page);
    const remove = drawer.getByRole("button", { name: "Uninstall Camp watch" });
    await expect(remove).toBeVisible();
    await reviewShot(page, "gizmo-remove-control");
    await remove.click();
    for (const tab of [page, guest])
      await expect(tab.locator('iframe[title="Camp watch"]')).toHaveCount(0);
    await market
      .getByRole("textbox", { name: /GitHub/ })
      .fill("https://github.com/example/gizmos/tree/main/gizmos/camp-watch");
    await market.getByRole("button", { name: "Install", exact: true }).click();
    await expect(watch(guest).getByRole("button", { name: "Midnight" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  } finally {
    await guestContext.close();
  }
});

test("a drawer artifact shares one installation state across players and reconnect", async ({
  page,
  browser,
}) => {
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Camp owner");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  const board = page.url();
  const market = await openGallery(page, "Gizmo marketplace");
  await market
    .getByRole("textbox", { name: /GitHub/ })
    .fill(
      "https://github.com/example/gizmos/blob/" + "b".repeat(40) + "/gizmos/camp-watch/gizmo.json",
    );
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const tool = page.getByRole("button", { name: "Camp watch", exact: true });
  await tool.click();
  await expect(watch(page).getByRole("button", { name: "Dusk" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await reviewShot(page, "drawer-artifact-open");
  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await guest.goto(board);
    await joinAs(guest, "Juniper");
    await openGallery(guest);
    await guest.getByRole("button", { name: "Camp watch", exact: true }).click();
    await watch(guest).getByRole("button", { name: "Dawn" }).click();
    await expect(watch(page).getByRole("button", { name: "Dawn" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await Promise.all([page.reload(), guest.reload()]);
    for (const tab of [page, guest]) {
      await openGallery(tab);
      await tab.getByRole("button", { name: "Camp watch", exact: true }).click();
      await expect(watch(tab).getByRole("button", { name: "Dawn" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(tab.locator("[data-artifact-piece]")).toHaveCount(0);
    }
    await reviewShot(guest, "drawer-artifact-reconnected");
  } finally {
    await context.close();
  }
});
