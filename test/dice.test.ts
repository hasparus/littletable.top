import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import type { BoardRoom } from "../src/board-room";
import type { Roll, ThrowEvent } from "../src/dice-notation";

import { landedFeature } from "../client/src/dice-solids";
import { DiceWorld, frameAt, type TraySnapshot } from "../client/src/dice-world";
import { addRollColumns, rollDie } from "../src/dice";
import { ROLL_LOG_LENGTH } from "../src/limits";
import { call, pass, restartRoom, roll, seat, until } from "./support";

const isResult = (message: { data?: unknown }) =>
  (message.data as { type?: string } | undefined)?.type === "roll";

const boardRooms = (env as unknown as { BoardRoom: DurableObjectNamespace<BoardRoom> }).BoardRoom;

async function launchDice(board: string, token: string, dice: number[]) {
  const response = await call(`/rooms/${board}/roll`, token, {
    method: "POST",
    headers: { Prefer: "respond-async" },
    body: JSON.stringify({ dice }),
  });
  expect(response.status).toBe(202);
  return (await response.json()) as ThrowEvent;
}

describe("rolling", () => {
  it(
    "recovers overlapping launches and records the physical faces once after landing",
    { timeout: 15000 },
    async () => {
      const board = "tray-restart";
      const token = await pass({ board });
      const guest = await pass({ board, sub: "g:1" });
      const events = await Promise.all([
        launchDice(board, token, [6, 20]),
        launchDice(board, guest, [8]),
      ]);
      events.sort((a, b) => a.id - b.id);
      expect(events[0]!.dice.every((die) => !("value" in die))).toBe(true);
      const history = async () =>
        (await (await call(`/rooms/${board}/rolls`, token)).json()) as Roll[];
      expect(await history()).toEqual([]);
      await restartRoom(board);
      await expect.poll(async () => (await history()).length, { timeout: 10000 }).toBe(2);
      const recorded = await history();
      expect(recorded).toMatchObject(events.map(({ id, seed }) => ({ id, seed })));
      const observer = new DiceWorld();
      for (const event of events) observer.add(event);
      const matched = new Set<number>();
      const end = frameAt(events[1]!.at + 15000);
      for (
        let frame = observer.frame;
        frame < end && observer.dice.some((d) => !d.asleep);
        frame++
      ) {
        observer.advance(frame + 1);
        for (const receipt of recorded) {
          const bodies = observer.dice.filter((die) => die.source.id === receipt.id);
          if (
            bodies.every(
              (body, index) =>
                body.asleep &&
                landedFeature(body.solid, body.rotation).value === receipt.dice[index]?.value,
            )
          )
            matched.add(receipt.id);
        }
      }
      expect(matched.size).toBe(2);
      await expect
        .poll(async () => {
          const { base } = (await (await call(`/rooms/${board}/rolls?tray=1`, token)).json()) as {
            base: TraySnapshot;
          };
          return base.dice.map((die) => die.rotation);
        })
        .toEqual(observer.dice.map((die) => die.rotation));
    },
  );

  it(
    "resumes a physical explosion after a room restart and scores its two landings once",
    { timeout: 20000 },
    async () => {
      const board = "chain-restart";
      const token = await pass({ board });
      const watcher = await seat(board, token);
      const response = await call(`/rooms/${board}/roll`, token, {
        method: "POST",
        headers: { Prefer: "respond-async" },
        body: JSON.stringify({ expression: "d6x1>=1", color: "#bb3344" }),
      });
      expect(response.status).toBe(202);
      const first = (await response.json()) as ThrowEvent;
      const throws = () =>
        watcher.received.flatMap(({ data }) => {
          const notice = data as { type?: string; roll?: ThrowEvent } | undefined;
          return notice?.type === "throw" && notice.roll ? [notice.roll] : [];
        });
      await expect.poll(() => throws().length, { timeout: 8000 }).toBe(2);
      const bonus = throws()[1]!;
      expect(bonus).toMatchObject({
        id: first.id,
        offset: 1,
        parent: 0,
        color: first.color,
        dice: [{ sides: 6 }],
      });
      const replay = new DiceWorld();
      replay.add(first);
      replay.advance(frameAt(bonus.at));
      const parent = replay.dice[0]!;
      expect(parent.asleep).toBe(true);
      const face = landedFeature(parent.solid, parent.rotation).value;
      replay.add(bonus);
      const extra = replay.dice[1]!;
      expect(extra.position).toEqual([
        parent.position[0],
        parent.position[1] + parent.sphere + extra.sphere,
        parent.position[2],
      ]);
      expect(extra.velocity[1]).toBeGreaterThan(0);
      replay.advance(frameAt(bonus.at + 15000));
      const bonusFace = landedFeature(extra.solid, extra.rotation).value;
      await restartRoom(board);
      const history = async () =>
        (await (await call(`/rooms/${board}/rolls`, token)).json()) as Roll[];
      await expect.poll(async () => (await history()).length, { timeout: 10000 }).toBe(1);
      expect(await history()).toMatchObject([
        {
          id: first.id,
          dice: [{ value: face }, { value: bonusFace }],
          outcome: { total: face + bonusFace },
        },
      ]);
      const pickup = await call(`/rooms/${board}/roll`, await pass({ board, sub: "g:1" }), {
        method: "POST",
        headers: { Prefer: "respond-async" },
        body: JSON.stringify({ dice: [6], rerollOf: { id: first.id, index: 1 } }),
      });
      expect(pickup.status).toBe(202);
      expect(await pickup.json()).toMatchObject({ color: first.color });
    },
  );

  it("shows every seat the same dice and keeps them in the log", async () => {
    const ania = await seat("dice", await pass({ board: "dice" }));
    const guest = await seat("dice", await pass({ board: "dice", name: "Guest", sub: "g:1" }));

    const response = await roll("dice", await pass({ board: "dice" }), [6, 6, 20]);
    const rolled: Roll = await response.json();

    expect(rolled.dice.map((die) => die.sides)).toEqual([6, 6, 20]);
    expect(rolled.name).toBe("Ania");
    for (const person of [ania, guest]) {
      await until(() => person.received.some(isResult));
      expect(person.received.find(isResult)?.data).toEqual({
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
      await until(() => person.received.some(isResult));
      expect(person.received.find(isResult)?.data).toEqual({
        roll: rolled,
        type: "roll",
      });
    }
    const log = await call(`/rooms/${board}/rolls`, token);
    expect(await log.json()).toEqual([rolled]);
  });

  it.each(["2d6kh1", "d6x1>=1"])(
    "posts one chat total for %s after landing and keeps it through a later pickup",
    { timeout: 15000 },
    async (expression) => {
      const board = expression === "2d6kh1" ? "physical-chat" : "exploding-chat";
      const owner = await pass({ board });
      const guest = await pass({ board, sub: "g:1" });
      const watcher = await seat(board, guest);
      const sent = call(`/rooms/${board}/chat`, owner, {
        method: "POST",
        body: "/r " + expression,
      });
      await until(() =>
        watcher.received.some(
          (message) => (message.data as { type?: string } | undefined)?.type === "throw",
        ),
      );
      const history = async () => await (await call(`/rooms/${board}/chat`, guest)).json();
      expect(await history()).toEqual([]);
      const message = await (await sent).json();
      const [receipt] = (await (await call(`/rooms/${board}/rolls`, guest)).json()) as Roll[];
      const values = receipt!.dice.map((die) => die.value);
      expect(values).toHaveLength(2);
      expect(message).toMatchObject({
        diceTotal: expression === "2d6kh1" ? Math.max(...values) : values[0]! + values[1]!,
      });
      const pickup = await call(`/rooms/${board}/roll`, guest, {
        method: "POST",
        body: JSON.stringify({ dice: [6], rerollOf: { id: receipt!.id, index: 0 } }),
      });
      expect(pickup.ok).toBe(true);
      expect(await history()).toEqual([message]);
    },
  );

  it("posts the name of the side a tossed coin landed on", { timeout: 15000 }, async () => {
    const board = "named-coin";
    const token = await pass({ board });
    const sent = await call(`/rooms/${board}/chat`, token, {
      method: "POST",
      body: "/r 1d2{reszka,orzeł}",
    });
    const message = await sent.json();
    const [roll] = (await (await call(`/rooms/${board}/rolls`, token)).json()) as Roll[];
    const [die] = roll!.dice;
    expect(["reszka", "orzeł"][die!.value - 1]).toBe(die!.name);
    expect(message).toMatchObject({ diceNames: die!.name, diceTotal: die!.value });
    expect(await (await call(`/rooms/${board}/chat`, token)).json()).toEqual([message]);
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
      const rolled = await room.roll({ ...person, sub: "u:" + index }, { expression: "d1" });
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
    await until(() => watcher.received.some(isResult));
    expect(watcher.received.find(isResult)?.data).toEqual({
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
    await until(() => watcher.received.some(isResult));
    expect(watcher.received.find(isResult)?.data).toEqual({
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
    const local = new DiceWorld();
    local.add(original);
    const request = {
      dice: [6],
      color: "#4444aa",
      rerollOf: { id: original.id, index: 1 },
      launch: { x: 0.4, z: 0.2, vx: -1, vz: 0.3 },
    };
    const results = await Promise.all([post(request, guest), post(request, other)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const saved: Roll = await results.find((result) => result.ok)!.json();
    expect(saved).toMatchObject({
      rerollOf: request.rerollOf,
      seed: local.dice[1]!.flickSeed,
      color: original.color,
      dice: [{ sides: 6, value: expect.any(Number) }],
    });
    const log: Roll[] = await (await call(`/rooms/${board}/rolls`, owner)).json();
    expect(log).toHaveLength(2);
    expect(log[0]).toEqual(original);
  });

  it(
    "rejects a stale pickup when the tray is full and the original die has left",
    { timeout: 30000 },
    async () => {
      const board = "full-dice-tray";
      const post = async (player: number, body: unknown) =>
        call(`/rooms/${board}/roll`, await pass({ board, sub: "g:" + player }), {
          body: JSON.stringify(body),
          method: "POST",
        });
      const first: Roll = await (await post(1, { dice: [6] })).json();
      for (const player of [2, 3, 4])
        expect((await post(player, { dice: Array.from({ length: 20 }, () => 6) })).status).toBe(
          200,
        );
      expect((await post(5, { rerollOf: { id: first.id, index: 0 }, dice: [6] })).status).toBe(409);
    },
  );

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
    const board = "seeds";
    const events = await Promise.all(
      Array.from({ length: 6 }, async (_, person) => {
        const token = await pass({ board, sub: `u:${person}` });
        return launchDice(board, token, [20]);
      }),
    );
    const seeds = events.map((event) => event.seed);
    for (const seed of seeds) {
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(2 ** 32);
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
    const start = await call("/rooms/fast/roll", token, {
      method: "POST",
      headers: { Prefer: "respond-async" },
      body: JSON.stringify({ dice: [6] }),
    });
    expect(start.ok).toBe(true);
    expect((await roll("fast", token, [6])).status).toBe(429);
  });

  it("keeps only the latest fifty rolls", async () => {
    for (let person = 0; person < 52; person++) {
      await call("/rooms/long/roll", await pass({ board: "long", sub: `u:${person}` }), {
        method: "POST",
        body: JSON.stringify({ expression: "d1" }),
      });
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
