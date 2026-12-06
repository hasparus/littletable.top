import { describe, expect, it } from "vitest";

import { trackerOrigin } from "../src/owlbear-practice-source";
import { call, linkReset, pass } from "./support";

describe("shared Owlbear Initiative Tracker", () => {
  it("persists the owner's installation for participants and checks the active board link", async () => {
    const board = "obr-install";
    const owner = await pass({ board, owner: true });
    const guest = await pass({ board, sub: "g:participant" });
    const route = "/rooms/" + board + "/owlbear";
    expect((await call(route, null)).status).toBe(403);
    expect(await (await call(route, guest)).json()).toEqual({
      publisher: trackerOrigin,
      installed: false,
    });
    expect((await call(route, guest, { method: "PUT" })).status).toBe(403);
    expect(await (await call(route, owner, { method: "PUT" })).json()).toEqual({
      publisher: trackerOrigin,
      installed: true,
    });
    expect(await (await call(route, guest)).json()).toEqual({
      publisher: trackerOrigin,
      installed: true,
    });
    expect((await call(route, guest, { method: "DELETE" })).status).toBe(403);
    expect(await (await call(route, owner, { method: "DELETE" })).json()).toEqual({
      publisher: trackerOrigin,
      installed: false,
    });
    const reset = await linkReset({ board, link: 1 });
    expect((await call("/rooms/" + board + "/link", reset, { method: "POST" })).status).toBe(204);
    expect((await call(route, guest)).status).toBe(403);
    expect((await call(route, owner, { method: "PUT" })).status).toBe(403);
  });
});
