import { expect, test } from "@playwright/test";

import { STANDALONE } from "../ports";
import { openGallery, reachEditor, signInAs } from "./helpers";

test("an Owlbear background extension attaches a shader to a locked map and edits it from an embed", async ({
  page,
}) => {
  const origin = "https://effects.example";
  await page.route(origin + "/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (path === "/manifest.json")
      return route.fulfill({
        headers,
        json: {
          manifest_version: 1,
          name: "Lighting",
          background_url: "/background.html",
        },
      });
    return route.fulfill({
      headers,
      contentType: "text/html",
      body: `<body>
    <button>Change light</button>
    <button>Remove light</button>
    <button>Show sky</button>
    <script>
    const origin=atob(new URL(location.href).searchParams.get("obrref")).split(" ")[0]
    let ref
    const call=(id,data={})=>parent.postMessage({id:"OBR_"+id,ref,nonce:"_qa",data},origin)
    const uniforms=x=>[{name:"color",value:{x,y:1-x,z:0}}]
    const icons=label=>[{label,filter:{every:[{key:"layer",value:"MAP"}],permissions:["UPDATE"]}}]
    addEventListener("message",({data:{id,data}})=>{
      if(id==="OBR_READY"){
        ref=data.ref
        if(location.pathname==="/background.html"){
          call("CONTEXT_MENU_CREATE",{id:"add",icons:icons("Light map")})
          call("CONTEXT_MENU_CREATE",{id:"edit",icons:icons("Adjust light"),embed:{url:"/edit.html",height:120}})
          call("CONTEXT_MENU_CREATE",{id:"invalid",icons:icons("Invalid"),embed:{url:"https://other.example/"}})
        }
      }
      if(id==="OBR_CONTEXT_MENU_EVENT_CLICK"&&data.id==="add"){
        const item=data.context.items[0]
        call("SCENE_ITEMS_UPDATE_ITEMS",{updates:[{id:item.id,metadata:{lighting:true}}]})
        call("SCENE_ITEMS_UPDATE_ITEMS",{updates:[{id:item.id,position:{x:0,y:0}}]})
        call("SCENE_LOCAL_ADD_ITEMS",{items:[{
          id:"light",name:"Light",type:"EFFECT",effectType:"ATTACHMENT",attachedTo:item.id,
          width:0,height:0,position:item.position,uniforms:uniforms(1),
          sksl:"uniform float3 color; uniform float2 size; half4 main(float2 p){return half4(color,p.x<size.x?1:0);}"
        }]})
      }
      if(id==="OBR_SCENE_ITEMS_UPDATE_ITEMS_ERROR_qa")document.body.append("Locked")
    })
    document.querySelector("button").onclick=()=>call("SCENE_LOCAL_UPDATE_ITEMS",{updates:[{id:"light",uniforms:uniforms(0)}]})
    document.querySelectorAll("button")[1].onclick=()=>call("SCENE_LOCAL_DELETE_ITEMS",{ids:["light"]})
    document.querySelectorAll("button")[2].onclick=()=>{
      const base={type:"EFFECT",position:{x:0,y:0},width:0,height:0}
      call("SCENE_LOCAL_ADD_ITEMS",{items:[
        {...base,id:"sun",name:"Sun",effectType:"STANDALONE",position:{x:200,y:200},width:100,height:100,zIndex:2,
        sksl:"half4 main(float2 p){return half4(1,1,0,1);}"},
        {...base,id:"sky",name:"Sky",effectType:"VIEWPORT",zIndex:1,
        sksl:"half4 main(float2 p){return half4(0,0,1,1);}"}
      ]})
    }
    </script>`,
    });
  });
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Lighting GM");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByTestId("canvas").first()).toBeVisible();
  await reachEditor(page);
  await page.evaluate(() => {
    globalThis.__editor
      .createShape({
        type: "geo",
        isLocked: true,
        x: 150,
        y: 150,
        props: { geo: "rectangle", w: 200, h: 200 },
      })
      .selectNone();
  });
  const market = await openGallery(page, "Gizmo marketplace");
  await market
    .getByRole("textbox", { name: /Install from a link/ })
    .fill(origin + "/manifest.json");
  await market.getByRole("button", { name: "Review", exact: true }).click();
  await market.getByRole("checkbox", { name: "Run in the background" }).check();
  await expect(market.getByRole("group", { name: "Additional access" })).toBeVisible();
  for (const name of ["Read all visible pieces", "Create and edit pieces"])
    await market.getByRole("checkbox", { name }).check();
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "Gizmo gallery" });
  await gallery.getByText("Lighting", { exact: true }).click();
  await gallery.getByRole("combobox", { name: "Select a piece" }).selectOption({ index: 1 });
  await gallery.getByRole("button", { name: "Use as map" }).click();
  await gallery.getByRole("button", { name: "Light map" }).click();
  await expect(gallery.getByRole("button", { name: "Invalid" })).toHaveCount(0);
  await expect(
    page.frameLocator('iframe[title="Lighting"]').frameLocator("iframe").locator("body"),
  ).toContainText("Locked");
  const layer = page.locator("canvas[data-owlbear-effects]");
  const pixels = () =>
    layer.evaluate((canvas) => {
      if (!(canvas instanceof HTMLCanvasElement)) throw new TypeError("Missing layer");
      const probe = document.createElement("canvas");
      probe.width = innerWidth;
      probe.height = innerHeight;
      const ctx = probe.getContext("2d")!;
      ctx.drawImage(canvas, 0, 0, innerWidth, innerHeight);
      return [250, 50].map((x) => [...ctx.getImageData(x, 250, 1, 1).data]);
    });
  await expect.poll(pixels).toEqual([
    [255, 0, 0, 255],
    [0, 0, 0, 0],
  ]);
  expect(
    await page.evaluate(() => {
      const map = globalThis.__editor.getOnlySelectedShape();
      return [
        map?.isLocked,
        map?.x,
        Object.values(map?.meta ?? {}).some(
          (value) => JSON.stringify(value) === '{"lighting":true}',
        ),
      ];
    }),
  ).toEqual([true, 150, true]);
  await gallery.getByRole("button", { name: "Adjust light" }).click();
  const frame = page.frameLocator('iframe[title="Adjust light"]').frameLocator("iframe");
  await frame.getByRole("button", { name: "Change light" }).click();
  await expect.poll(pixels).toEqual([
    [0, 255, 0, 255],
    [0, 0, 0, 0],
  ]);
  await frame.getByRole("button", { name: "Remove light" }).click();
  await expect(layer).toHaveCount(0);
  await frame.getByRole("button", { name: "Show sky" }).click();
  await expect.poll(pixels).toEqual([
    [255, 255, 0, 255],
    [0, 0, 255, 255],
  ]);
  await page.evaluate(() => {
    globalThis.__editor.setCamera({ x: 0, y: 0, z: 2 });
  });
  await expect.poll(pixels).toEqual([
    [0, 0, 255, 255],
    [0, 0, 255, 255],
  ]);
});
