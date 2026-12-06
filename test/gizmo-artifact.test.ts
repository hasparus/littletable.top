import { createShapeId, PageRecordType, toRichText } from "@tldraw/tlschema";
import { ZERO_INDEX_KEY } from "@tldraw/utils";
import { expect, it } from "vitest";

import type { InstalledGizmo } from "../src/gizmo-packages";

import { gizmoFrame } from "../src/gizmo-frame";
import { geoRecord } from "../src/ops/records";
import { call, pass, seat, until } from "./support";

it("serves the package renderer in its own opaque document with restricted resources and navigation", () => {
  const origin = "https://board.test";
  for (const [path, source] of [
    ["/gizmo-frame", origin + "/gizmo-render"],
    ["/gizmo-render", "'none'"],
  ] as const) {
    const response = gizmoFrame(new Request(origin + path), path === "/gizmo-render");
    const directives = response.headers.get("Content-Security-Policy")?.split("; ");
    expect(directives).toEqual(
      expect.arrayContaining([
        "sandbox allow-scripts",
        "default-src 'none'",
        "connect-src 'none'",
        "form-action 'none'",
        "worker-src 'none'",
        "frame-src " + source,
      ]),
    );
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("X-DNS-Prefetch-Control")).toBe("off");
  }
});

it("accepts one artifact edit per revision and rejects invalid state and locked pieces", async () => {
  const board = "watch-state";
  const owner = await pass({ board, owner: true });
  const guest = await pass({ board, sub: "g:watch" });
  const url = "https://github.com/test/gizmos/blob/" + "1".repeat(40) + "/watch/gizmo.json";
  const install = await call(`/rooms/${board}/gizmos`, owner, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  expect(install.status).toBe(200);
  const { manifest } = await install.json<InstalledGizmo>();
  const piece = createShapeId("camp");
  const page = PageRecordType.createId("page");
  const record = geoRecord(
    {
      id: piece,
      parentId: page,
      x: 0,
      y: 0,
      index: ZERO_INDEX_KEY,
      meta: {
        gizmo: {
          version: 1,
          kind: "artifact",
          url,
          name: manifest.name,
          preview: manifest.preview,
          revision: 0,
          value: '{"watch":"Dusk"}',
        },
      },
    },
    {
      color: "black",
      dash: "draw",
      fill: "solid",
      font: "draw",
      size: "m",
      geo: "rectangle",
      growY: 0,
      h: 80,
      w: 160,
      richText: toRichText(""),
    },
  );
  const writer = await seat(board, owner);
  const reader = await seat(board, guest);
  const write = (revision: number, value: string) =>
    call(`/rooms/${board}/gizmo-state`, guest, {
      method: "POST",
      body: JSON.stringify({ piece, page, url, revision, value }),
    });
  try {
    writer.send({ type: "push", clientClock: 1, diff: { [piece]: ["put", record] } });
    await until(() => reader.received.some((e) => JSON.stringify(e).includes(piece)));
    expect((await write(0, "not JSON")).status).toBe(400);
    expect((await write(0, JSON.stringify("🎲".repeat(1100)))).status).toBe(400);
    const attempts = await Promise.all([write(0, '"First"'), write(0, '"Second"')]);
    expect(attempts.map((r) => r.status).sort()).toEqual([204, 409]);
    writer.send({
      type: "push",
      clientClock: 2,
      diff: { [piece]: ["patch", { isLocked: ["put", true] }] },
    });
    await until(() =>
      reader.received.some((e) => JSON.stringify(e).includes('"isLocked":["put",true]')),
    );
    expect((await write(1, '"Locked"')).status).toBe(409);
  } finally {
    writer.close();
    reader.close();
  }
});
