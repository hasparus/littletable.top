import { createShapeId, PageRecordType, toRichText } from "@tldraw/tlschema";
import { ZERO_INDEX_KEY } from "@tldraw/utils";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import type { InstalledGizmo } from "../src/gizmo-packages";

import { evaluateRule } from "../src/gizmo-rule-runner";
import { geoRecord } from "../src/ops/records";
import { call, pass, restartRoom, seat, until } from "./support";

it("serializes two players' rules and remembers the committed round across retries and eviction", async () => {
  const board = "shared-rule";
  const owner = await pass({ board, owner: true });
  const guest = await pass({ board, sub: "g:peer" });
  const url = "https://github.com/test/gizmos/blob/" + "1".repeat(40) + "/round/gizmo.json";
  const install = await call(`/rooms/${board}/gizmos`, owner, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  expect(install.status).toBe(200);
  const { manifest } = await install.json<InstalledGizmo>();
  const shape = createShapeId("round");
  const page = PageRecordType.createId("page");
  const piece = geoRecord(
    {
      id: shape,
      parentId: page,
      x: 0,
      y: 0,
      index: ZERO_INDEX_KEY,
      meta: {
        gizmo: {
          kind: "button",
          version: 1,
          name: manifest.name,
          preview: manifest.preview,
          hits: 0,
          round: 900,
          url,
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
      w: 80,
      richText: toRichText(""),
    },
  );
  const writer = await seat(board, owner);
  const player = await seat(board, guest);
  try {
    writer.send({ type: "push", clientClock: 1, diff: { [shape]: ["put", piece] } });
    await until(() => player.received.some((event) => JSON.stringify(event).includes(shape)));
    const press = (token: string | null, id: string) =>
      call(`/rooms/${board}/gizmo-actions`, token, {
        method: "POST",
        body: JSON.stringify({ button: shape, page, id }),
      });
    const id = crypto.randomUUID();
    expect((await press(null, id)).status).toBe(403);
    const responses = await Promise.all([press(owner, id), press(guest, crypto.randomUUID())]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const values = await Promise.all(responses.map((r) => r.json<{ round: number }>()));
    expect(values.map(({ round }) => round).sort()).toEqual([3, 5]);
    await until(() =>
      player.received.some(
        (event) =>
          JSON.stringify(event).includes('"round":5') ||
          JSON.stringify(event).includes('"round":["put",5]'),
      ),
    );
    await restartRoom(board);
    expect(await (await press(owner, id)).json()).toEqual(values[0]);
    expect(await (await press(guest, crypto.randomUUID())).json()).toEqual({ round: 7 });
  } finally {
    writer.close();
    player.close();
  }
});

it.each([
  ["out of range", "return {round:10000};"],
  ["fractional round", "return {round:1.5};"],
  ["string round", "return {round:'2'};"],
  ["no round", "return {};"],
  ["invalid rule", "return )"],
])("rejects %s without committing a round", async (_name, source) => {
  const { GizmoRules } = env as unknown as { GizmoRules: WorkerLoader };
  expect(await evaluateRule(GizmoRules, source, 1)).toBeNull();
});
