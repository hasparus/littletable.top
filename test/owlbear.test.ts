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
      presentation: "drawer",
      installed: false,
    });
    expect(
      (
        await call(route, guest, {
          method: "PUT",
          headers: { "X-Tracker-Publisher": trackerOrigin },
        })
      ).status,
    ).toBe(403);
    expect(
      await (
        await call(route, owner, {
          method: "PUT",
          headers: { "X-Tracker-Publisher": trackerOrigin },
        })
      ).json(),
    ).toEqual({
      publisher: trackerOrigin,
      presentation: "drawer",
      installed: true,
    });
    expect(await (await call(route, guest)).json()).toEqual({
      publisher: trackerOrigin,
      presentation: "drawer",
      installed: true,
    });
    const stalePublisher = await call(route, owner, {
      method: "PUT",
      headers: { "X-Tracker-Publisher": "https://previous-publisher.test" },
    });
    expect(stalePublisher.status).toBe(409);
    const setPresentation = (token: string, mode: string) =>
      call(route, token, {
        method: "PATCH",
        headers: { "X-Tracker-Publisher": trackerOrigin, "X-Tracker-Presentation": mode },
      });
    expect((await setPresentation(guest, "board")).status).toBe(403);
    expect((await setPresentation(owner, "window")).status).toBe(400);
    for (const presentation of ["board", "floating"]) {
      expect((await setPresentation(owner, presentation)).status).toBe(200);
      expect(await (await call(route, guest)).json()).toEqual({
        publisher: trackerOrigin,
        installed: true,
        presentation,
      });
    }
    expect((await call(route, guest, { method: "DELETE" })).status).toBe(403);
    expect(await (await call(route, owner, { method: "DELETE" })).json()).toEqual({
      publisher: trackerOrigin,
      presentation: "drawer",
      installed: false,
    });
    const reset = await linkReset({ board, link: 1 });
    expect((await call("/rooms/" + board + "/link", reset, { method: "POST" })).status).toBe(204);
    expect((await call(route, guest)).status).toBe(403);
    expect(
      (
        await call(route, owner, {
          method: "PUT",
          headers: { "X-Tracker-Publisher": trackerOrigin },
        })
      ).status,
    ).toBe(403);
  });
});
