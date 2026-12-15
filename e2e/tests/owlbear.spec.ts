import { expect, test, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { trackerOrigin } from "../../src/owlbear-practice-source";
import { STANDALONE } from "../ports";
import { joinAs, openGallery, reachEditor, reviewShot, signInAs } from "./helpers";

async function serveTracker(context: BrowserContext, folder: string) {
  await context.route(trackerOrigin + "/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!/^\/(?:[\w.-]+|assets\/[\w.-]+)?$/u.test(path)) return route.abort();
    await route.fulfill({
      path: join(folder, "dist", path === "/" ? "index.html" : path),
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
}

test("the owner installs Owlbear Initiative Tracker and a second player advances the same encounter", async ({
  page,
  browser,
}, info) => {
  const folder = info.outputPath("publisher");
  mkdirSync(folder, { recursive: true });
  execFileSync("tar", ["-xzf", "e2e/fixtures/owlbear-initiative.tar.gz", "-C", folder, "dist"]);
  await page.context().setExtraHTTPHeaders({ "CF-Connecting-IP": "192.0.2.182" });
  await serveTracker(page.context(), folder);
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Initiative GM");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByRole("button", { name: "Dice", exact: true })).toBeVisible();
  await reachEditor(page);
  await page.evaluate(() => {
    const editor = globalThis.__editor;
    for (const [index, name] of ["Ash", "Wren"].entries()) {
      editor.createShape({
        type: "geo",
        x: 540 + index * 155,
        y: 310 + index * 80,
        props: {
          geo: "ellipse",
          fill: "semi",
          color: index === 0 ? "green" : "blue",
          richText: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: name }] }],
          },
        },
      });
    }
    editor.select(...editor.getCurrentPageShapes().map((token) => token.id));
  });
  await reviewShot(page, "owlbear-board-default");
  const market = await openGallery(page, "Gizmo marketplace");
  await expect(market.getByText(/Initiative Tracker/)).toHaveCount(0);
  const input = market.getByRole("textbox", { name: "Install from a link" });
  await input.scrollIntoViewIfNeeded();
  await reviewShot(page, "owlbear-links");
  await input.fill(trackerOrigin + "/manifest.json");
  await market.getByRole("button", { name: "Review", exact: true }).click();
  await expect(market.getByText("Initiative Tracker", { exact: true })).toBeVisible();
  await reviewShot(page, "owlbear-board-review");
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const ownerDrawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  await ownerDrawer.getByText("Initiative Tracker", { exact: true }).click();
  await ownerDrawer.getByRole("button", { name: "Open", exact: true }).click();
  const ownerFrame = page.frameLocator('iframe[title="Initiative Tracker"]').frameLocator("iframe");
  await ownerDrawer.getByRole("button", { name: "Add to Initiative" }).click();
  const ash = ownerFrame.getByRole("listitem").filter({ hasText: "Ash" });
  await ash.getByRole("textbox").fill("18");
  await reviewShot(page, "owlbear-board-owner");
  const player = await browser.newContext({
    extraHTTPHeaders: { "CF-Connecting-IP": "192.0.2.183" },
  });
  try {
    await serveTracker(player, folder);
    const guest = await player.newPage();
    await guest.goto(page.url());
    await joinAs(guest, "Iona");
    const open = async () => {
      const drawer = await openGallery(guest);
      await drawer.getByText("Initiative Tracker", { exact: true }).click();
      await drawer.getByRole("button", { name: "Open" }).click();
      return guest.frameLocator('iframe[title="Initiative Tracker"]').frameLocator("iframe");
    };
    const guestFrame = await open();
    await expect(
      guestFrame.getByRole("listitem").filter({ hasText: "Ash" }).getByRole("textbox"),
    ).toHaveValue("18");
    await guestFrame.getByRole("button", { name: "next" }).click();
    await expect(ownerFrame.locator(".Mui-selected")).toHaveText(/Ash/u);
    await guestFrame.getByText("Wren", { exact: true }).dblclick();
    await reachEditor(guest);
    await expect
      .poll(() =>
        guest.evaluate(() => {
          const token = globalThis.__editor.getOnlySelectedShape();
          return token && globalThis.__editor.getShapeUtil(token).getText(token);
        }),
      )
      .toBe("Wren");
    await reviewShot(guest, "owlbear-board-player");
    await guest.reload();
    const rejoined = await open();
    await expect(rejoined.locator(".Mui-selected")).toHaveText(/Ash/u);
    await rejoined.getByRole("button", { name: "next" }).click();
    await expect(ownerFrame.locator(".Mui-selected")).toHaveText(/Wren/u);
    const location = ownerDrawer.getByRole("combobox", { name: "Show in" });
    await location.selectOption("board");
    await expect(page.locator("[data-owlbear-window] iframe")).toBeVisible();
    await expect(guest.locator("[data-owlbear-window] iframe")).toBeVisible();
    await ownerDrawer.getByRole("button", { name: "Close", exact: true }).click();
    await expect(ownerFrame.locator(".Mui-selected")).toHaveText(/Wren/u);
    await reviewShot(page, "owlbear-shared-piece");
    await openGallery(page);
    await ownerDrawer.getByText("Initiative Tracker", { exact: true }).click();
    await location.selectOption("floating");
    await expect(page.getByRole("dialog", { name: "Initiative Tracker" })).toBeVisible();
    await expect(page.locator("[data-owlbear-window]")).toHaveCount(0);
    await ownerDrawer.getByRole("button", { name: "Close", exact: true }).click();
    await expect(ownerFrame.locator(".Mui-selected")).toHaveText(/Wren/u);
    await reviewShot(page, "owlbear-floating");
    await page.getByRole("button", { name: "Close window" }).click();
    await expect(page.locator('iframe[title="Initiative Tracker"]')).toHaveCount(0);
    await openGallery(page);
    await ownerDrawer.getByText("Initiative Tracker", { exact: true }).click();
    await ownerDrawer.getByRole("button", { name: "Uninstall" }).click();
    await expect(guest.locator('iframe[title="Initiative Tracker"]')).toHaveCount(0);
  } finally {
    await player.close();
  }
});

test("manifest review isolates publisher pages and grants only the selected operations", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const publisher = "https://other.example";
  const loaded: string[] = [];
  await page.route(publisher + "/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (pathname.endsWith("manifest.json")) {
      return route.fulfill({
        headers,
        json: {
          manifest_version: 1,
          name: "Drawing tools",
          action: {
            popover: pathname.startsWith("/invalid") ? "https://wrong.test/" : "./panel.html",
          },
          background_url: "./background.html",
        },
      });
    }
    loaded.push(pathname);
    return route.fulfill({
      headers,
      contentType: "text/html",
      body: `<body><script>
    let reference;
    const origin=atob(new URL(location.href).searchParams.get("obrref")).split(" ")[0];
    const call=(id,data={})=>parent.postMessage({id,ref:reference,nonce:"_test",data},origin);
    addEventListener("message",({data:{id,data}})=>{
      if(id==="OBR_READY"){
        reference=data.ref;
        call("OBR_PLAYER_GET_NAME");
        call("OBR_SCENE_GRID_SET_SCALE",{scale:"5ft"});
        call("OBR_ACTION_SET_BADGE_TEXT",{badgeText:"On duty"});
        call("OBR_SCENE_LOCAL_ADD_ITEMS",{items:[{id:"ring",type:"SHAPE",shapeType:"CIRCLE",name:"Local ring",position:{x:50,y:50},width:40,height:40}]});
        call("OBR_TOOL_CREATE",{id:"paint",icons:[{label:"Paint"}],defaultMode:"paint-mode"});
        call("OBR_TOOL_MODE_CREATE",{id:"paint-mode",icons:[{label:"Paint mode"}]});
        call("OBR_PLAYER_SET_METADATA",{update:{mode:"sketching"}});
        call("OBR_BROADCAST_SEND_MESSAGE",{channel:"sketch",data:{tag:"shared"},options:{destination:"ALL"}});
        call("OBR_SCENE_ITEMS_ADD_ITEMS",{items:[{id:"sample",type:"SHAPE",shapeType:"CIRCLE",name:"Star",position:{x:200,y:200},width:90,height:90}]});
        call("OBR_SCENE_FOG_SET_FILLED",{filled:true});
        call("OBR_POPOVER_OPEN",{id:"malicious",url:"https://wrong.test/"});
      }
      if(id==="OBR_SCENE_GRID_SET_SCALE_RESPONSE_test")call("OBR_SCENE_GRID_GET_SCALE");
      if(id==="OBR_SCENE_GRID_GET_SCALE_RESPONSE_test")document.body.append(data.parsed.multiplier+data.parsed.unit);
      if(id==="OBR_TOOL_EVENT_CLICK")call("OBR_TOOL_ACTIVATE",{id:data.id});
      if(id==="OBR_PLAYER_EVENT_CHANGE" && data.player?.metadata.mode==="sketching")document.body.append("metadata synced");
      if(id==="OBR_BROADCAST_MESSAGE_sketch")document.body.append(data.data.tag);
      if(id==="OBR_SCENE_LOCAL_EVENT_CHANGE"&&data.items.some(item=>item.id==="ring"))document.body.append("ring drawn");
      if(id==="OBR_PLAYER_GET_NAME_RESPONSE_test") document.body.append(data.name);
      if(id==="OBR_SCENE_ITEMS_ADD_ITEMS_RESPONSE_test")call("OBR_SCENE_ITEMS_DELETE_ITEMS",{ids:["sample"]});
      if(id.endsWith("_ERROR_test"))document.body.append(id);
    })
    </script>`,
    });
  });
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Painter");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByTestId("canvas").first()).toBeVisible();
  await reachEditor(page);
  const market = await openGallery(page, "Gizmo marketplace");
  const input = market.getByRole("textbox", { name: /Install from a link/ });
  await input.scrollIntoViewIfNeeded();
  await reviewShot(page, "owlbear-links-phone");
  const review = market.getByRole("button", { name: "Review", exact: true });
  await input.fill(publisher + "/invalid/manifest.json");
  await review.click();
  await expect(market.getByRole("alert")).toBeVisible();
  await input.fill(publisher + "/nested/manifest.json");
  await review.click();
  const background = market.getByRole("checkbox", { name: "Run in the background" });
  await expect(background).not.toBeChecked();
  await background.check();
  await input.fill(publisher + "/other/manifest.json");
  await expect(background).toHaveCount(0);
  await review.click();
  await expect(background).not.toBeChecked();
  await reviewShot(page, "owlbear-review-phone");
  const access = market.getByRole("group", { name: "Additional access" });
  const choices = access.getByRole("checkbox");
  await expect(choices).toHaveCount(7);
  for (const choice of await choices.all()) {
    await expect(choice).toBeVisible();
    await expect(choice).not.toBeChecked();
  }
  const read = access.getByRole("checkbox", { name: "Read all visible pieces" });
  const edit = access.getByRole("checkbox", { name: "Create and edit pieces" });
  const remove = access.getByRole("checkbox", { name: "Delete pieces" });
  await expect(edit).toBeDisabled();
  await expect(remove).toBeDisabled();
  await read.check();
  await edit.check();
  await remove.check();
  await read.uncheck();
  await expect(edit).not.toBeChecked();
  await expect(remove).not.toBeChecked();
  await expect(edit).toBeDisabled();
  await expect(remove).toBeDisabled();
  await access.getByRole("checkbox", { name: "Change the square grid" }).check();
  await read.check();
  await edit.check();
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "Gizmo gallery" });
  await gallery.getByText("Drawing tools").click();
  expect(loaded).toEqual([]);
  await gallery.getByRole("button", { name: "Open", exact: true }).click();
  const frame = page.frameLocator('iframe[title="Drawing tools"]').frameLocator("iframe");
  await expect(frame.locator("body")).toContainText("Painter");
  for (const operation of ["SCENE_ITEMS_DELETE_ITEMS", "SCENE_FOG_SET_FILLED", "POPOVER_OPEN"])
    await expect(frame.locator("body")).toContainText("OBR_" + operation + "_ERROR");
  for (const text of ["metadata synced", "shared", "ring drawn", "5ft"])
    await expect(frame.locator("body")).toContainText(text);
  await expect(gallery.getByText("On duty")).toBeVisible();
  await gallery.getByRole("button", { name: "Paint", exact: true }).click();
  await expect(gallery.getByRole("button", { name: "Paint mode" })).toBeVisible();
  await gallery.getByRole("button", { name: "Paint", exact: true }).click();
  await expect(gallery.getByRole("button", { name: "Paint mode" })).toHaveCount(0);
  expect(loaded).toEqual(["/other/panel.html"]);
  expect(
    await page.evaluate(() =>
      globalThis.__editor
        .getCurrentPageShapes()
        .map((shape) => globalThis.__editor.getShapeUtil(shape).getText(shape)),
    ),
  ).toEqual(["Star"]);
});
