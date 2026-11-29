import type { Editor } from "tldraw";

import { expect, type Page, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import { boardAt, STANDALONE } from "../ports";
import {
  closeSheet,
  joinAs,
  onBoard,
  openSheet,
  phone,
  putNote,
  reachEditor,
  sheet,
} from "./helpers";
import { fixture } from "./tldr";

test.use({ colorScheme: "dark" });

test("the owner can write over the shared board without sharing the note", async ({
  browser,
  page: owner,
}) => {
  await owner.goto(`${STANDALONE}/`);
  await owner.getByRole("link", { name: "Sign in" }).click();
  await owner.getByLabel("Name").fill("Game master");
  await owner.getByRole("button", { name: "Continue" }).click();
  await owner.getByRole("button", { name: "New board" }).click();
  await expect(owner).toHaveURL(boardAt(STANDALONE));
  await expect(owner.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();

  const guest = await phone(browser, owner.url());
  await joinAs(guest, "Guest");
  const toggle = owner.getByRole("button", { name: "Secret layer" });
  await expect(guest.getByRole("button", { name: "Secret layer" })).toHaveCount(0);
  const sharedText = "The road lies ahead";
  const privateText = "An ambush just past the bridge";
  await putNote(owner, { at: { x: 110, y: 230 }, text: sharedText });
  await expect(onBoard(guest, sharedText)).toBeVisible();
  const canUndo = async () => {
    await reachEditor(owner);
    return owner.evaluate(() => (globalThis as unknown as { __editor: Editor }).__editor.canUndo());
  };
  expect(await canUndo()).toBe(true);
  const sharedPosition = await onBoard(owner, sharedText).boundingBox();
  const draw = owner.getByTestId("tools.draw");
  await draw.click();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(owner.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  await expect(draw).toHaveAttribute("aria-pressed", "true");
  const backdropText = onBoard(owner, sharedText).filter({ visible: true });
  await expect(backdropText).toBeVisible();
  await expect.poll(() => backdropText.boundingBox()).toEqual(sharedPosition);
  await expect(owner.locator("[inert] .tl-theme__dark").first()).toBeVisible();
  const arriving = "The bridge is raised";
  await putNote(guest, { at: { x: 105, y: 460 }, text: arriving });
  await expect(onBoard(owner, arriving)).toBeVisible();
  await putNote(owner, { at: { x: 110, y: 380 }, text: privateText });
  await expect(onBoard(owner, privateText)).toBeVisible();
  await expect(onBoard(guest, privateText)).toHaveCount(0);

  const secondTab = await owner.context().newPage();
  await secondTab.goto(owner.url());
  await secondTab.getByRole("button", { name: "Secret layer" }).click();
  await expect(onBoard(secondTab, privateText)).toBeVisible();

  const hand = owner.getByTestId("tools.hand");
  await hand.click();
  await toggle.click();
  await expect(hand).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect.poll(canUndo).toBe(true);
  await expect(onBoard(owner, sharedText)).toBeVisible();
  await expect(onBoard(owner, privateText)).not.toBeVisible();
  await guest.reload();
  await expect(onBoard(guest, sharedText)).toBeVisible();
  await expect(onBoard(guest, privateText)).toHaveCount(0);
  await secondTab.close();
  await guest.context().close();

  await toggle.click();
  await expect(onBoard(owner, privateText)).toBeVisible();
  await reachEditor(owner);
  await owner.evaluate(() => {
    const editor = (globalThis as unknown as { __editor: Editor }).__editor;
    for (let index = editor.getPages().length; index < editor.options.maxPages; index++) {
      editor.createPage({ name: `Private page ${index}` });
    }
  });
  await toggle.click();
  await reachEditor(owner);
  await owner.evaluate(() => {
    const editor = (globalThis as unknown as { __editor: Editor }).__editor;
    const name = "Unmapped shared page";
    editor.createPage({ name });
    editor.setCurrentPage(editor.getPages().find((page) => page.name === name)!.id);
  });
  await toggle.click();
  await expect(owner.getByText("The secret layer has reached its page limit.")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await owner.getByRole("button", { name: "Open private pages" }).click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

test("switching layers stops the rest of an in-progress file drop", async ({ page }) => {
  await page.goto(`${STANDALONE}/boards`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill("Importer");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(boardAt(STANDALONE));
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();

  const release = Promise.withResolvers<null>();
  await page.route("**/files", async (route) => {
    await release.promise;
    await route.continue();
  });
  await reachEditor(page);
  const drop = page.evaluate(
    ({ board, image }) => {
      const editor = (globalThis as unknown as { __editor: Editor }).__editor;
      const png = Uint8Array.from(atob(image), (char) => char.codePointAt(0)!);
      return editor.putExternalContent({
        files: [
          new File([board], "first.tldr"),
          new File([board], "second.tldr"),
          new File([png], "map.png", { type: "image/png" }),
        ],
        type: "files",
      });
    },
    {
      board: readFileSync(fixture("table.tldr"), "utf8"),
      image: readFileSync(fixture("map.png"), "base64"),
    },
  );
  try {
    await expect(page.getByRole("progressbar", { name: "Images uploaded: 0 of 2" })).toBeVisible();
    const toggle = page.getByRole("button", { name: "Secret layer" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  } finally {
    release.resolve(null);
    await drop;
  }
  const shared = await page.evaluate(() => {
    const editor = (globalThis as unknown as { __editor: Editor }).__editor;
    return { pages: editor.getPages().length, shapes: editor.getCurrentPageShapes().length };
  });
  expect(shared).toEqual({ pages: 1, shapes: 0 });
});

async function paste(page: Page, text: string, y: number) {
  await reachEditor(page);
  await page.evaluate(
    ({ text, y }) =>
      globalThis.__editor.putExternalContent({ point: { x: 240, y }, text, type: "text" }),
    { text, y },
  );
  await expect(onBoard(page, text)).toBeVisible();
}

test("the owner's search finds both layers and opens the one a result is on", async ({ page }) => {
  await page.goto(`${STANDALONE}/boards`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill("Game master");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page).toHaveURL(boardAt(STANDALONE));
  await expect(page.getByRole("button", { exact: true, name: "Dice" })).toBeVisible();
  const sharedText = "The road lies ahead";
  const privateText = "An ambush just past the bridge";
  await paste(page, sharedText, 160);
  const entered = page.getByRole("button", { name: "Secret layer" });
  await entered.click();
  await expect(entered).toHaveAttribute("aria-pressed", "true");
  await paste(page, privateText, 360);

  const visit = await page.context().newPage();
  const secretSockets: string[] = [];
  visit.on("websocket", (socket) => {
    if (socket.url().includes("/secret/connect")) secretSockets.push(socket.url());
  });
  await visit.goto(page.url());
  const toggle = visit.getByRole("button", { name: "Secret layer" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const field = visit.getByRole("combobox", { name: "Search the board" });
  const options = visit.getByRole("listbox", { name: "Results" }).getByRole("option");
  // WARNING: The list is read when search opens, so reopen it until the other tab's note is saved.
  await expect(async () => {
    if (await sheet(visit, "Search").isVisible()) await closeSheet(visit, "Search");
    await openSheet(visit, "Search");
    await field.fill("ambush");
    await expect(options).toHaveText([/^An ambush just past the bridge\s*Secret layer$/u], {
      timeout: 2000,
    });
  }).toPass();
  expect(secretSockets).toHaveLength(0);
  await options.first().click();
  await expect(sheet(visit, "Search")).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(visit.getByRole("img", { name: `Found: ${privateText}` })).toBeVisible();

  await openSheet(visit, "Search");
  await field.fill("road");
  await expect(options).toHaveText([/^The road lies ahead$/u]);
  await options.first().click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(visit.getByRole("img", { name: `Found: ${sharedText}` })).toBeVisible();
  await expect(onBoard(visit, privateText)).not.toBeVisible();
  await visit.close();
});
