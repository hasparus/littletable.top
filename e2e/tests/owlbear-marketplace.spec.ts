import { expect, test } from "@playwright/test";

import { STANDALONE } from "../ports";
import { openGallery, signInAs } from "./helpers";

test("only a reviewed manifest can load publisher modules in a credentialless frame", async ({
  page,
}) => {
  const publisher = "https://ticker.battle-system.com";
  const requests: string[] = [];
  await page
    .context()
    .addCookies([
      { name: "session", value: "existing", url: publisher, secure: true, sameSite: "None" },
    ]);
  await page.route(publisher + "/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requests.push(path);
    if (path.endsWith("manifest.json")) return route.abort();
    if (path === "/panel.js")
      return route.fulfill({
        contentType: "text/javascript",
        body: `
          const origin = atob(new URL(location.href).searchParams.get("obrref")).split(" ")[0]
          addEventListener("message", ({ data: { id, data } }) => {
            if (id !== "OBR_READY") return
            const badge = badgeText => parent.postMessage({
              id:"OBR_ACTION_SET_BADGE_TEXT", ref:data.ref, nonce:"_test", data:{badgeText}
            },origin)
            badge("Running")
            document.querySelector("button").onclick = () => badge(undefined)
          })`,
      });
    return route.fulfill({
      contentType: "text/html",
      body: '<button>Clear</button><script type="module" src="/panel.js"></script>',
    });
  });
  await page.goto(STANDALONE + "/boards");
  await page.getByRole("link", { name: "Sign in" }).click();
  await signInAs(page, "Timer GM");
  await page.getByRole("button", { name: "New board" }).click();
  await expect(page.getByTestId("canvas").first()).toBeVisible();
  const market = await openGallery(page, "Gizmo marketplace");
  const input = market.getByRole("textbox", { name: "Install from a link" });
  const review = market.getByRole("button", { name: "Review", exact: true });
  await input.fill(publisher + "/other/manifest.json");
  await review.click();
  await expect.poll(() => requests).toContain("/other/manifest.json");
  await expect(review).toBeEnabled();
  await input.fill(publisher + "/manifest.json");
  await review.click();
  await market.getByRole("button", { name: "Install", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Gizmo gallery" });
  await drawer.getByText("Ticker!", { exact: true }).click();
  await drawer.getByRole("button", { name: "Open", exact: true }).click();
  const relay = page.frameLocator('iframe[title="Ticker!"]');
  await expect(relay.locator("iframe")).toHaveAttribute("credentialless", "");
  await expect(drawer.getByText("Running")).toBeVisible();
  await relay.frameLocator("iframe").getByRole("button", { name: "Clear" }).click();
  await expect(drawer.getByText("Running")).toHaveCount(0);
  expect(requests).not.toContain("/manifest.json");
  const panel = relay.frameLocator("iframe").locator("body");
  expect(await panel.evaluate(() => document.cookie)).toBe("");
  expect((await page.context().cookies(publisher)).map((cookie) => cookie.name)).toContain(
    "session",
  );
});
