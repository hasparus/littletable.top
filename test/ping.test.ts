import type { TLGroupShape, TLPageId, TLParentId } from "@tldraw/tlschema";

import { createShapeId, PageRecordType } from "@tldraw/tlschema";
import { ZERO_INDEX_KEY } from "@tldraw/utils";
import { expect, it } from "vitest";

import type { ChatMessage } from "../src/chat";

import { call, pass, seat, until } from "./support";

const PAGE = "page:page" as TLPageId;

const send = (board: string, token: string, body: unknown) =>
  call(`/rooms/${board}/ping`, token, { body: JSON.stringify(body), method: "POST" });

const chatEvents = (connection: Awaited<ReturnType<typeof seat>>) =>
  connection.received.filter(({ type }) => type === "custom").map(({ data }) => data);

it("shows a ping to everyone at the board as a chat line that stays in the history", async () => {
  const board = "ping-broadcast";
  const [ownerPass, guestPass] = await Promise.all([
    pass({ board, owner: true }),
    pass({ board, name: "Bea", sub: "g:bea" }),
  ]);
  const [owner, guest] = await Promise.all([seat(board, ownerPass), seat(board, guestPass)]);

  const response = await send(board, guestPass, { page: PAGE, x: 120, y: -40 });
  expect(response.status).toBe(200);
  const message: ChatMessage = await response.json();
  expect(message).toMatchObject({ name: "Bea", ping: { page: PAGE, x: 120, y: -40 }, text: "" });

  await until(() => chatEvents(owner).length === 1 && chatEvents(guest).length === 1);
  expect(chatEvents(owner)).toEqual([{ message, type: "chat" }]);
  expect(chatEvents(guest)).toEqual([{ message, type: "chat" }]);
  const history = await call(`/rooms/${board}/chat`, ownerPass);
  expect(await history.json()).toEqual([message]);
});

it("refuses a malformed ping, a missing page and a second ping in quick succession", async () => {
  const board = "ping-refusals";
  const token = await pass({ board });
  await seat(board, token);

  expect((await call(`/rooms/${board}/ping`, token)).status).toBe(404);
  expect((await send(board, token, { page: PAGE, x: "left", y: 0 })).status).toBe(400);
  expect((await send(board, token, { page: "page:missing", x: 0, y: 0 })).status).toBe(409);
  expect((await send(board, token, { page: PAGE, x: 0, y: 0 })).status).toBe(200);
  expect((await send(board, token, { page: PAGE, x: 10, y: 0 })).status).toBe(429);
  const other = await pass({ board, name: "Bea", sub: "g:bea" });
  expect((await send(board, other, { page: PAGE, x: 10, y: 0 })).status).toBe(200);
});

it("names a place only when it is a place on the pinged page", async () => {
  const board = "ping-places";
  const owner = await pass({ board, owner: true });
  const writer = await seat(board, owner);
  const elsewhere = PageRecordType.createId("elsewhere");
  const group = (name: string, parentId: TLParentId, meta = {}): TLGroupShape => ({
    id: createShapeId(name),
    index: ZERO_INDEX_KEY,
    isLocked: false,
    meta,
    opacity: 1,
    parentId,
    props: {},
    rotation: 0,
    type: "group",
    typeName: "shape",
    x: 0,
    y: 0,
  });
  const crypt = group("crypt", PAGE, { place: "Crypt" });
  const altar = group("altar", crypt.id);
  const tower = group("tower", elsewhere, { place: "Tower" });
  writer.send({
    clientClock: 1,
    diff: {
      [elsewhere]: [
        "put",
        { id: elsewhere, index: "a2", meta: {}, name: "Elsewhere", typeName: "page" },
      ],
      ...Object.fromEntries([crypt, altar, tower].map((shape) => [shape.id, ["put", shape]])),
    },
    type: "push",
  });
  await until(() =>
    writer.received.some(({ data }) => JSON.stringify(data)?.includes('"push_result"')),
  );

  const pingFrom = async (sub: string, place: string) => {
    const token = await pass({ board, name: sub, sub });
    const response = await send(board, token, { page: PAGE, place, x: 0, y: 0 });
    return ((await response.json()) as ChatMessage).ping;
  };
  expect(await pingFrom("g:crypt", crypt.id)).toEqual({ page: PAGE, place: crypt.id, x: 0, y: 0 });
  expect(await pingFrom("g:altar", altar.id)).toEqual({ page: PAGE, x: 0, y: 0 });
  expect(await pingFrom("g:tower", tower.id)).toEqual({ page: PAGE, x: 0, y: 0 });
});
