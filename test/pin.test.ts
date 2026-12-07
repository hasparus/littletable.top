import type { TLGroupShape, TLPageId } from "@tldraw/tlschema";

import { createShapeId, toRichText } from "@tldraw/tlschema";
import { ZERO_INDEX_KEY } from "@tldraw/utils";
import { expect, it } from "vitest";

import { call, pass, seat, until } from "./support";

const PAGE = "page:page" as TLPageId;

it("lets owners and managers pin a document or embed on everyone else's screen", async () => {
  const board = "pin";
  const [ownerPass, managerPass, guestPass] = await Promise.all([
    pass({ board, owner: true }),
    pass({ board, role: "manager", sub: "a:manager" }),
    pass({ board, sub: "g:guest" }),
  ]);
  const [owner, manager, guest] = await Promise.all([
    seat(board, ownerPass),
    seat(board, managerPass),
    seat(board, guestPass),
  ]);
  const base = { index: ZERO_INDEX_KEY, isLocked: false, meta: {}, opacity: 1, parentId: PAGE };
  const doc = {
    ...base,
    id: createShapeId("notes"),
    props: { h: 400, richText: toRichText("Session notes"), w: 300 },
    rotation: 0,
    type: "doc",
    typeName: "shape",
    x: 0,
    y: 0,
  };
  const group: TLGroupShape = {
    ...base,
    id: createShapeId("group"),
    props: {},
    rotation: 0,
    type: "group",
    typeName: "shape",
    x: 0,
    y: 0,
  };
  owner.send({
    clientClock: 1,
    diff: { [doc.id]: ["put", doc], [group.id]: ["put", group] },
    type: "push",
  });
  await until(() =>
    owner.received.some(({ data }) => JSON.stringify(data)?.includes('"push_result"')),
  );
  const send = (token: string, body: object) =>
    call(`/rooms/${board}/pin`, token, { body: JSON.stringify(body), method: "POST" });
  const pins = (connection: typeof guest) =>
    connection.received.filter(({ type }) => type === "custom").map(({ data }) => data);

  expect((await send(guestPass, { id: doc.id })).status).toBe(403);
  expect((await send(ownerPass, {})).status).toBe(400);
  expect((await send(ownerPass, { id: group.id })).status).toBe(409);
  expect((await send(ownerPass, { id: "shape:missing" })).status).toBe(409);
  expect((await send(ownerPass, { id: doc.id })).status).toBe(204);
  await until(() => pins(guest).length === 1 && pins(manager).length === 1);
  expect((await send(managerPass, { id: doc.id })).status).toBe(204);
  await until(() => pins(owner).length === 1);

  const expected = { id: doc.id, type: "pin" };
  expect(pins(guest)).toEqual([expected, expected]);
  expect(pins(manager)).toEqual([expected]);
  expect(pins(owner)).toEqual([expected]);
});
