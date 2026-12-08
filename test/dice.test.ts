import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import type { BoardRoom } from "../src/board-room";
import type { Roll } from "../src/dice-notation";

import { addRollColumns, rollDie } from "../src/dice";
import { ROLL_LOG_LENGTH } from "../src/limits";
import { call, pass, roll, seat, until } from "./support";

const boardRooms = (env as unknown as { BoardRoom: DurableObjectNamespace<BoardRoom> }).BoardRoom;

describe("rolling", () => {
  it("shows every seat the same dice and keeps them in the log", async () => {
    const ania = await seat("dice", await pass({ board: "dice" }));
    const guest = await seat("dice", await pass({ board: "dice", name: "Guest", sub: "g:1" }));

    const response = await roll("dice", await pass({ board: "dice" }), [6, 6, 20]);
    const rolled: Roll = await response.json();

    expect(rolled.dice.map((die) => die.sides)).toEqual([6, 6, 20]);
    expect(rolled.name).toBe("Ania");
    for (const person of [ania, guest]) {
      await until(() => person.received.some((message) => message.type === "custom"));
      expect(person.received.find((message) => message.type === "custom")?.data).toEqual({
        roll: rolled,
        type: "roll",
      });
    }
    const log = await call("/rooms/dice/rolls", await pass({ board: "dice", sub: "g:1" }));
    expect(await log.json()).toEqual([rolled]);
  });

  it("records a notation roll once, in group order, and sends it to each seat", async () => {
    const board = "notation";
    const token = await pass({ board });
    const ania = await seat(board, token);
    const guest = await seat(board, await pass({ board, name: "Guest", sub: "g:1" }));
    const expression = "3k6kh2 + d20 - 2";
    const response = await call(`/rooms/${board}/roll`, token, {
      body: JSON.stringify({ expression }),
      method: "POST",
    });
    expect(response.status).toBe(200);
    const rolled: Roll = await response.json();
    expect(rolled.expression).toBe(expression);
    expect(rolled.dice.map((die) => die.sides)).toEqual([6, 6, 6, 20]);
    for (const person of [ania, guest]) {
      await until(() => person.received.some((message) => message.type === "custom"));
      expect(person.received.find((message) => message.type === "custom")?.data).toEqual({
        roll: rolled,
        type: "roll",
      });
    }
    const log = await call(`/rooms/${board}/rolls`, token);
    expect(await log.json()).toEqual([rolled]);
  });

  it("keeps a chat roll after the roll log reaches its retention limit", async () => {
    const board = "chat-roll-retention";
    const room = boardRooms.get(boardRooms.idFromName(board));
    const person = {
      avatar: null,
      board,
      link: 0,
      name: "Roller",
      owner: false,
      role: "write",
      sub: "u:chat",
    } as const;
    const message = await room.sendChat(person, "/r 2d1count1+");
    expect(message).toMatchObject({ diceTotal: 2, text: "2d1count1+" });
    expect(await room.rolls(person)).toMatchObject([
      { chat: true, expression: "2d1count1+", outcome: { total: 2 } },
    ]);

    for (let index = 0; index < ROLL_LOG_LENGTH; index++) {
      const rolled = await room.roll({ ...person, sub: "u:" + index }, { dice: [6] });
      expect(rolled).toHaveProperty("dice");
    }
    expect(await room.rolls(person)).not.toContainEqual(
      expect.objectContaining({ expression: "2d1count1+" }),
    );
    expect(await room.chatHistory(person)).toEqual([message]);
  });

  it("rejects an unbounded explosion without logging a result", async () => {
    const board = "endless-dice";
    const token = await pass({ board });
    const response = await call("/rooms/" + board + "/roll", token, {
      body: JSON.stringify({ expression: "d1!" }),
      method: "POST",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "limit" });
    expect(await (await call("/rooms/" + board + "/rolls", token)).json()).toEqual([]);
  });

  it("shares a flick's bounded launch and records the result as a normal roll", async () => {
    const board = "flick";
    const token = await pass({ board });
    const watcher = await seat(board, await pass({ board, sub: "g:1" }));
    const launch = { vx: 0.5, vz: -0.75, x: -0.5, z: 0.25 };
    const post = (body: unknown) =>
      call(`/rooms/${board}/roll`, token, {
        body: JSON.stringify(body),
        method: "POST",
      });
    expect((await post({ dice: [20], launch: { ...launch, vz: -1.01 } })).status).toBe(400);
    expect((await post({ dice: [6, 20], launch })).status).toBe(400);

    const response = await post({ dice: [20], launch });
    expect(response.ok).toBe(true);
    const rolled: Roll = await response.json();
    expect(rolled.launch).toEqual(launch);
    expect(rolled.dice).toEqual([{ sides: 20, value: expect.any(Number) }]);
    await until(() => watcher.received.some((message) => message.type === "custom"));
    expect(watcher.received.find((message) => message.type === "custom")?.data).toEqual({
      roll: rolled,
      type: "roll",
    });
    const { launch: _liveLaunch, ...result } = rolled;
    const log = await call(`/rooms/${board}/rolls`, token);
    expect(await log.json()).toEqual([result]);
  });

  it("shows every seat the thrower's tray shape on a live roll, but not in the log", async () => {
    const board = "tray-aspect";
    const token = await pass({ board });
    const watcher = await seat(board, await pass({ board, sub: "g:1" }));
    const post = (body: unknown) =>
      call(`/rooms/${board}/roll`, token, { body: JSON.stringify(body), method: "POST" });
    for (const aspect of [0.39, 2.51, "1.6"]) {
      expect((await post({ aspect, dice: [6] })).status).toBe(400);
    }
    expect((await post({ aspect: 3, expression: "d6" })).status).toBe(400);

    expect((await post({ dice: [6], color: "red" })).status).toBe(400);
    const rolled: Roll = await (await post({ aspect: 1.6, color: "#4465e9", dice: [6, 8] })).json();
    expect(rolled.color).toBe("#4465e9");
    expect(rolled.aspect).toBe(1.6);
    await until(() => watcher.received.some((message) => message.type === "custom"));
    expect(watcher.received.find((message) => message.type === "custom")?.data).toEqual({
      roll: rolled,
      type: "roll",
    });
    const { aspect: _liveAspect, ...result } = rolled;
    const log = await call(`/rooms/${board}/rolls`, token);
    expect(await log.json()).toEqual([result]);
  });

  it("rerolls a shared die once with its original color while leaving its past result in the log", async () => {
    const board = "shared-reroll";
    const owner = await pass({ board });
    const guest = await pass({ board, sub: "g:1" });
    const other = await pass({ board, sub: "g:2" });
    const post = (body: unknown, token = owner) =>
      call(`/rooms/${board}/roll`, token, { body: JSON.stringify(body), method: "POST" });
    const original: Roll = await (await post({ dice: [20, 6], color: "#bb3344" })).json();
    const request = { dice: [6], color: "#4444aa", rerollOf: { id: original.id, index: 1 } };
    const results = await Promise.all([post(request, guest), post(request, other)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const saved: Roll = await results.find((result) => result.ok)!.json();
    expect(saved).toMatchObject({
      rerollOf: request.rerollOf,
      color: original.color,
      dice: [{ sides: 6, value: expect.any(Number) }],
    });
    const log: Roll[] = await (await call(`/rooms/${board}/rolls`, owner)).json();
    expect(log).toHaveLength(2);
    expect(log[0]).toEqual(original);
  });

  it("rejects a stale pickup when the tray is full and the original die has left", async () => {
    const board = "full-dice-tray";
    const post = async (player: number, body: unknown) =>
      call(`/rooms/${board}/roll`, await pass({ board, sub: "g:" + player }), {
        body: JSON.stringify(body),
        method: "POST",
      });
    const first: Roll = await (await post(1, { dice: [6] })).json();
    for (const player of [2, 3, 4])
      expect((await post(player, { dice: Array.from({ length: 20 }, () => 6) })).status).toBe(200);
    expect((await post(5, { rerollOf: { id: first.id, index: 0 }, dice: [6] })).status).toBe(409);
  });

  it("throws a chat roll on the tray shape the sender asks for", async () => {
    const board = "chat-tray-aspect";
    const token = await pass({ board });
    const watcher = await seat(board, await pass({ board, sub: "g:1" }));
    const send = (query: string) =>
      call(`/rooms/${board}/chat${query}`, token, { body: "/r d20", method: "POST" });
    expect((await send("?aspect=wide")).status).toBe(400);
    expect((await send("?aspect=0.5&color=%23ff8787")).status).toBe(200);
    const rollOf = () =>
      watcher.received
        .map((message) => message.data as { roll?: Roll } | undefined)
        .find((data) => data?.roll !== undefined)?.roll;
    await until(() => rollOf() !== undefined);
    expect(rollOf()).toMatchObject({
      aspect: 0.5,
      color: "#ff8787",
      chat: true,
      expression: "d20",
    });
  });

  it("rejects invalid notation without falling back to dice or creating a log entry", async () => {
    const board = "bad-notation";
    const token = await pass({ board });
    const response = await call(`/rooms/${board}/roll`, token, {
      body: JSON.stringify({ dice: [6], expression: "3d6kh4" }),
      method: "POST",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "rule" });
    const log = await call(`/rooms/${board}/rolls`, token);
    expect(await log.json()).toEqual([]);
  });

  it.each([
    ["no dice", []],
    ["too many dice", Array.from({ length: 21 }, () => 6)],
    ["a die that does not exist", [7]],
    ["something that is not a pool", "2d6"],
  ])("refuses %s", async (_label, dice) => {
    const response = await roll("bad", await pass({ board: "bad" }), dice);
    expect(response.status).toBe(400);
    const log = await call("/rooms/bad/rolls", await pass({ board: "bad" }));
    expect(await log.json()).toEqual([]);
  });

  it("gives each roll its own unsigned 32-bit seed", async () => {
    const seeds: unknown[] = [];
    for (let person = 0; person < 6; person++) {
      const response = await roll(
        "seeds",
        await pass({ board: "seeds", sub: `u:${person}` }),
        [20],
      );
      seeds.push(((await response.json()) as Roll).seed);
    }
    for (const seed of seeds) {
      expect(Number.isInteger(seed) && (seed as number) >= 0 && (seed as number) < 2 ** 32).toBe(
        true,
      );
    }
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });

  it("still loads a log from before seeds and notation", async () => {
    const board = "before-seeds";
    const token = await pass({ board });
    await roll(board, token, [6]);
    const room = boardRooms.get(boardRooms.idFromName(board));
    await runInDurableObject(room, (_instance, state) => {
      const { sql } = state.storage;
      sql.exec("DELETE FROM rolls");
      sql.exec("ALTER TABLE rolls DROP COLUMN color");
      sql.exec("ALTER TABLE rolls DROP COLUMN seed");
      sql.exec("ALTER TABLE rolls DROP COLUMN expression");
      sql.exec(
        "INSERT INTO rolls (at, sub, name, dice) VALUES (1, 'u:9', 'Old', '[{\"sides\":6,\"value\":4}]')",
      );
      addRollColumns(sql);
      addRollColumns(sql);
    });
    const log = await call(`/rooms/${board}/rolls`, token);
    expect(await log.json()).toEqual([
      {
        at: 1,
        dice: [{ sides: 6, value: 4 }],
        id: expect.any(Number),
        name: "Old",
        seed: null,
        sub: "u:9",
      },
    ]);
    const next = await roll(board, await pass({ board, sub: "u:2" }), [8]);
    expect(((await next.json()) as Roll).seed).toEqual(expect.any(Number));
  });

  it("refuses a second roll from the same person in the same instant", async () => {
    const token = await pass({ board: "fast" });
    expect((await roll("fast", token, [6])).status).toBe(200);
    expect((await roll("fast", token, [6])).status).toBe(429);
  });

  it("keeps only the latest fifty rolls", async () => {
    for (let person = 0; person < 52; person++) {
      await roll("long", await pass({ board: "long", sub: `u:${person}` }), [4]);
    }
    const log = await call("/rooms/long/rolls", await pass({ board: "long" }));
    const rolls: Roll[] = await log.json();
    expect(rolls.map((entry) => entry.sub)).toEqual(
      Array.from({ length: 50 }, (_, index) => `u:${index + 2}`),
    );
  });
});

describe("a die", () => {
  it.each([4, 6, 8, 10, 12, 20, 100])("with %i sides shows each face and no other", (sides) => {
    const faces = new Set(Array.from({ length: sides * 200 }, () => rollDie(sides)));
    expect([...faces].sort((a, b) => a - b)).toEqual(
      Array.from({ length: sides }, (_, index) => index + 1),
    );
  });
});
