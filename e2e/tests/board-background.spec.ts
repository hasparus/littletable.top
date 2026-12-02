import type { Editor } from "tldraw";

import { expect, test } from "@playwright/test";

import { STANDALONE } from "../ports";
import { joinAs, onBoard, phone, putNote, reachEditor, reviewShot } from "./helpers";
import { downloadTldr } from "./tldr";

test("board background follows collaborators and survives a reload", async ({ browser, page }) => {
  await page.goto(`${STANDALONE}/boards?lang=en`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill("Ada");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "New board" }).click();
  const menu = page.getByTestId("main-menu.button");
  await expect(menu).toBeVisible();

  const guest = await phone(browser, page.url());
  await joinAs(guest, "Sam");
  const canvasBackground = (client: typeof page) =>
    client.locator("[data-board-background]:visible");
  await expect(canvasBackground(guest)).toHaveAttribute("data-board-background", "default");

  await menu.click();
  await page.getByRole("menuitem", { name: "Background color" }).hover();
  const defaultColor = page.getByRole("menuitemcheckbox", { name: "Default" });
  await expect(defaultColor).toHaveAttribute("aria-checked", "true");
  await expect(defaultColor).toHaveAttribute("data-isactive", "true");
  const swatches = page.locator("[data-board-background-swatch]");
  await expect(swatches).toHaveCount(5);
  const swatchTops = await swatches.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().top),
  );
  expect(new Set(swatchTops).size).toBe(1);
  await expect(swatches.first()).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0.02)");
  const sage = page.getByRole("menuitemcheckbox", { name: "Sage" });
  await sage.click();
  await expect(defaultColor).toHaveAttribute("data-isactive", "false");
  await expect(sage).toHaveAttribute("data-isactive", "true");
  await expect(canvasBackground(page)).toHaveCSS("background-color", "rgb(235, 237, 231)");
  await expect(canvasBackground(guest)).toHaveCSS("background-color", "rgb(235, 237, 231)");
  await guest.emulateMedia({ colorScheme: "dark" });
  await expect(canvasBackground(guest)).toHaveCSS("background-color", "rgb(44, 47, 42)");
  await reviewShot(page, "board-background-sage");

  await page.reload();
  await expect(canvasBackground(page)).toHaveAttribute("data-board-background", "sage");
  await menu.click();
  await page.getByRole("menuitem", { name: "Background color" }).hover();
  await page.getByRole("menuitemcheckbox", { name: "Default" }).click();
  await expect(canvasBackground(guest)).toHaveAttribute("data-board-background", "default");
  await guest.context().close();
});

test("board color survives a file copy and appears in opaque SVG exports", async ({ page }) => {
  await page.goto(`${STANDALONE}/boards?lang=en`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill("Ada");
  await page.getByRole("button", { name: "Continue" }).click();
  const newBoard = page.getByRole("button", { name: "New board" });
  await newBoard.click();
  const menu = page.getByTestId("main-menu.button");
  const chooseColor = async (name: string) => {
    await menu.click();
    await page.getByRole("menuitem", { name: "Background color" }).hover();
    await page.getByRole("menuitemcheckbox", { name }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };
  await chooseColor("Sage");
  await putNote(page, { at: { x: 400, y: 350 }, text: "Map notes" });
  await reachEditor(page);
  const backgrounds = await page.evaluate(async () => {
    const { __editor: editor } = globalThis as unknown as { __editor: Editor };
    const shapes = [...editor.getCurrentPageShapeIds()];
    const results = await Promise.all([
      editor.getSvgString(shapes, { background: true, darkMode: false }),
      editor.getSvgString(shapes, { background: false, darkMode: false }),
    ]);
    return results.map((result) => {
      if (result === undefined) return null;
      const svg = new DOMParser().parseFromString(result.svg, "image/svg+xml");
      return svg.querySelector("svg")?.style.backgroundColor;
    });
  });
  expect(backgrounds).toEqual(["rgb(235, 237, 231)", "transparent"]);

  const json = await downloadTldr(page);
  await page.goto(`${STANDALONE}/boards`);
  await newBoard.click();
  const importBoard = async () => {
    const chooser = page.waitForEvent("filechooser");
    await menu.click();
    await page.getByRole("menuitem", { name: "Import a .tldr file…" }).click();
    const picker = await chooser;
    await picker.setFiles({
      buffer: Buffer.from(json),
      mimeType: "application/vnd.tldraw+json",
      name: "background.tldr",
    });
  };
  const background = page.locator("[data-board-background]:visible");
  await importBoard();
  await expect(background).toHaveAttribute("data-board-background", "sage");
  await chooseColor("Default");
  await importBoard();
  await expect(
    page.getByText("The file's pages were added to the board.", { exact: true }),
  ).toBeVisible();
  await expect(background).toHaveAttribute("data-board-background", "default");
});

test("text outlines turn off for one person and stay off after a reload", async ({
  browser,
  page,
}) => {
  await page.goto(`${STANDALONE}/boards?lang=en`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill("Ada");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "New board" }).click();
  await page.getByTestId("tools.text").click();
  await page.mouse.click(400, 350);
  // WARNING: tldraw focuses the new text box a moment after the click. Keys typed before that are lost.
  await expect(page.getByTestId("rich-text-area").locator("[contenteditable]")).toBeFocused();
  await page.keyboard.type("Goblin camp");
  await page.getByTestId("tools.select").click();
  await expect(onBoard(page, "Goblin camp")).not.toHaveCSS("text-shadow", "none");

  const guest = await phone(browser, page.url());
  await joinAs(guest, "Sam");
  const label = onBoard(guest, "Goblin camp");
  await expect(label).not.toHaveCSS("text-shadow", "none");
  const toggle = async () => {
    await guest.getByTestId("main-menu.button").click();
    const outlines = guest.getByRole("menuitemcheckbox", { name: "Text outlines" });
    const checked = await outlines.getAttribute("aria-checked");
    await outlines.click();
    await expect(outlines).not.toHaveAttribute("aria-checked", checked ?? "");
    await reviewShot(guest, `board-text-outlines-${checked === "true" ? "off" : "on"}`);
    await guest.keyboard.press("Escape");
  };
  await toggle();
  await expect(label).toHaveCSS("text-shadow", "none");
  await expect(onBoard(page, "Goblin camp")).not.toHaveCSS("text-shadow", "none");

  await guest.reload();
  await expect(label).toHaveCSS("text-shadow", "none");
  await toggle();
  await expect(label).not.toHaveCSS("text-shadow", "none");
  await guest.context().close();
});
