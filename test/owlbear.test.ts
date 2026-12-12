import { describe, expect, it } from "vitest";

import type { Installation } from "../src/owlbear-installation";

import { call, linkReset, pass } from "./support";

const entry = {
  name: "Clock",
  source: "https://clock.test/tools/manifest.json",
  panel: "https://clock.test/tools/action",
  width: 280,
  height: 300,
  access: {
    scene: true,
    edit: false,
    delete: false,
    grid: false,
    fog: false,
    upload: false,
    history: false,
    background: false,
  },
};
const post = (path: string, token: string, body: unknown) =>
  call(path, token, { method: "POST", body: JSON.stringify(body) });
describe("board extensions", () => {
  it("binds grants to one installation and the active board link", async () => {
    const board = "obr-install";
    const owner = await pass({ board, owner: true });
    const guest = await pass({ board, sub: "g:participant" });
    const route = "/rooms/" + board + "/owlbear";
    expect((await call(route, null)).status).toBe(403);
    expect(await (await call(route, guest)).json()).toEqual([]);
    const install = { kind: "install", extension: entry };
    expect((await post(route, guest, install)).status).toBe(403);
    const list = await (await post(route, owner, install)).json<Installation[]>();
    expect(list).toMatchObject([{ ...entry, presentation: "drawer" }]);
    const id = list[0]!.id;
    const source = entry.source;
    const change = { kind: "present", source, presentation: "board" };
    expect((await post(route, guest, change)).status).toBe(403);
    expect((await post(route, owner, { ...change, presentation: "window" })).status).toBe(400);
    expect((await post(route, owner, change)).status).toBe(200);
    expect((await post(route, owner, install)).status).toBe(409);
    const other = {
      ...entry,
      source: "https://clock.test/other/manifest.json",
      access: { ...entry.access, scene: false },
    };
    expect((await post(route, owner, { kind: "install", extension: other })).status).toBe(200);
    const both = await (await call(route, guest)).json<Installation[]>();
    expect(both).toMatchObject([{ ...entry, presentation: "board", id }, other]);
    const sdk = (token: string, input: unknown) => post(route + "?sdk", token, input);
    const update = {
      kind: "metadata",
      id,
      page: "here",
      scope: "room",
      update: { count: 5 },
      remove: [],
    };
    expect((await sdk(guest, update)).status).toBe(403);
    expect((await sdk(owner, update)).status).toBe(204);
    expect((await sdk(guest, { ...update, scope: "player" })).status).toBe(204);
    expect(await (await sdk(guest, { kind: "snapshot", id })).json()).toMatchObject({
      room: { count: 5 },
    });
    expect(await (await sdk(guest, { kind: "snapshot", id: both[1]!.id })).json()).toEqual({});
    const remove = { kind: "remove", source };
    expect((await post(route, guest, remove)).status).toBe(403);
    expect(await (await post(route, owner, remove)).json()).toMatchObject([other]);
    expect((await sdk(owner, update)).status).toBe(404);
    const reset = await linkReset({ board, link: 1 });
    expect((await call("/rooms/" + board + "/link", reset, { method: "POST" })).status).toBe(204);
    expect((await call(route, guest)).status).toBe(403);
    expect((await post(route, owner, install)).status).toBe(403);
  });
  it("rejects foreign pages, mixed content, credentials and grants without read access", async () => {
    const board = "obr-policy";
    const owner = await pass({ board, owner: true });
    for (const fields of [
      { source: "http://clock.test/manifest.json" },
      { source: "https://user@clock.test/manifest.json" },
      { source: "https://board.test/manifest.json", panel: "https://board.test/" },
      { panel: "https://other.test/" },
      { panel: "javascript:alert(1)" },
      { background: "https://other.test/bg" },
      { access: { ...entry.access, scene: false, delete: true } },
    ]) {
      expect(
        (
          await post("/rooms/" + board + "/owlbear", owner, {
            kind: "install",
            extension: { ...entry, ...fields },
          })
        ).status,
      ).toBe(400);
    }
    for (const origin of [
      "https://board.test",
      "https://*.test",
      "https://clock.test;",
      "http://clock.test",
    ])
      expect((await call("/owlbear-frame?origin=" + encodeURIComponent(origin), null)).status).toBe(
        400,
      );
    const frame = await call("/owlbear-frame?origin=https://clock.test", null);
    expect(frame.headers.get("content-security-policy")).toContain("frame-src https://clock.test;");
  });
});
