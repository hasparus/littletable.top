import { describe, expect, it } from "vitest";

import type { ThrowEvent } from "../src/dice-notation";

import { silence } from "../client/src/dice-physics";
import { DicePlayback, type BoardTray } from "../client/src/dice-playback";
import { DiceWorld, frameAt, type Flick } from "../client/src/dice-world";
import { LIVE_DICE_MS } from "../src/limits";

const launch = { x: -0.8, z: -0.6, vx: 0.6, vz: 0.4 };

function event(id: number, at: number, sides = 6): ThrowEvent {
  return {
    id,
    at,
    dice: [{ sides }],
    phase: "rolling",
    name: "Ada",
    sub: "ada",
    seed: id * 73,
    color: "#bb3344",
  };
}

function setup() {
  const room = new DiceWorld();
  room.add(event(1, 1000));
  room.advance(frameAt(5000));
  const history: BoardTray = { base: room.snapshot(), events: [], serverTime: 120, received: 0 };
  const player = new DicePlayback();
  player.advance(history, 5000);
  return { room, history, player, world: player.world };
}

function accept(flick: Flick, id: number, at: number) {
  return { ...event(id, at), seed: flick.seed, launch: flick.launch, rerollOf: flick.rerollOf };
}

describe("shared tray playback", () => {
  it("wakes for each die's one-minute expiry even with a later throw queued", () => {
    const { player, world, history } = setup();
    history.events.push(event(2, 11_000), event(3, 61_100));
    const before = player.advance(history, 60_999);
    expect(before.moving).toBe(false);
    expect(before.wake).toBe(frameAt(61_000));
    expect(world.dice.map((die) => die.source.id)).toEqual([1, 2]);

    expect(player.advance(history, 61_000).wake).toBe(frameAt(61_100));
    expect(world.dice.map((die) => die.source.id)).toEqual([2]);
    expect(player.advance(history, 71_000).wake).toBe(frameAt(121_100));
    expect(world.dice.map((die) => die.source.id)).toEqual([3]);
    expect(player.advance(history, 121_100).wake).toBeUndefined();
    expect(world.dice).toHaveLength(0);
  });

  it("takes the first physics step even if the frame began before pointerup", () => {
    const { player, world, history, room } = setup();
    const die = world.dice[0]!;
    const flick = player.release(die, 6, launch, 5113);
    const update = player.advance(history, 5100);
    expect(update.moving).toBe(true);
    expect(world.frame).toBe(die.born + 1);
    expect(world.id).toBe(1);
    const receipt = accept(flick, 2, 5400);
    history.events.push(receipt);
    player.advance(history, 5450);
    expect(world.dice[0]).toBe(die);
    expect(player.correcting(die)).toBe(false);
    room.add(receipt);
    room.advance(world.frame);
    expect(world.snapshot()).toEqual(room.snapshot());
    expect(player.reject(flick)).toBe(false);
    const duplicate = player.advance(history, 5450);
    expect(duplicate.impact).toEqual(silence());
    expect(world.snapshot()).toEqual(room.snapshot());
  });

  it.each([18, 120, 350])(
    "keeps an existing throw continuous when a flick arrives %i ms late",
    (delay) => {
      const { player, world, history, room } = setup();
      const other = event(2, 5100, 20);
      history.events.push(other);
      room.add(other);
      player.advance(history, 5160);
      const flick = player.release(world.dice[0]!, 6, launch, 5165);
      player.advance(history, 5166);
      const predicted = new DiceWorld();
      predicted.restore(world.snapshot());
      const now = 5166 + delay;
      predicted.advance(world.frame + frameAt(delay));
      const previous = predicted.dice.find((d) => d.source.id === 2)!;
      const receipt = accept(flick, 3, 5165 + delay);
      history.events.push(receipt);
      room.add(receipt);
      const update = player.advance(history, now);
      expect(update.impact).toEqual(silence());
      room.advance(world.frame);
      expect(world.snapshot()).toEqual(room.snapshot());
      const otherDie = world.dice.find((d) => d.source.id === 2)!;
      expect(player.pose(otherDie, now).position).toEqual(previous.position);
      expect(player.correcting(otherDie)).toBe(true);
      player.advance(history, now + 180);
      expect(player.correcting(otherDie)).toBe(false);
      expect(player.pose(otherDie, now + 180).position).toEqual(otherDie.position);
      expect(player.advance(history, 13000).moving).toBe(false);
      room.advance(world.frame);
      expect(world.snapshot()).toEqual(room.snapshot());
    },
  );

  it("keeps a pending flick moving across an intervening throw and converges in server order", () => {
    const { player, world, history, room } = setup();
    const flick = player.release(world.dice[0]!, 6, launch, 5100);
    player.advance(history, 5110);
    const other = event(2, 5150, 8);
    history.events.push(other);
    player.advance(history, 5210);
    const local = world.dice.find((d) => d.source.id === flick.id)!;
    expect(local.born).toBe(frameAt(flick.at));
    expect(world.dice).toHaveLength(2);
    const receipt = accept(flick, 3, 5400);
    history.events.push(receipt);
    player.advance(history, 5410);
    expect(world.dice.map((d) => d.source.id)).toEqual([2, 3]);
    room.add(other);
    room.add(receipt);
    player.advance(history, 12000);
    room.advance(world.frame);
    expect(world.snapshot()).toEqual(room.snapshot());
  });

  it("restores every participant after a refused flick and goes idle after correcting", () => {
    const { player, world, history, room } = setup();
    const flick = player.release(world.dice[0]!, 6, launch, 5100);
    player.advance(history, 5110);
    player.advance(history, 5320);
    expect(player.reject(flick)).toBe(true);
    const update = player.advance(history, 5330);
    expect(update.impact).toEqual(silence());
    room.advance(world.frame);
    expect(world.snapshot()).toEqual(room.snapshot());
    expect(player.advance(history, 5600).moving).toBe(false);
    expect(world.dice).toHaveLength(1);
    expect(player.advance(history, 1000 + LIVE_DICE_MS + 1).wake).toBeUndefined();
    expect(world.dice).toHaveLength(0);
  });

  it("does not resurrect a die that expired before the room refused its pickup", () => {
    const { player, world, history } = setup();
    const expiry = 1000 + LIVE_DICE_MS;
    player.advance(history, expiry - 100);
    const flick = player.release(world.dice[0]!, 6, launch, expiry - 50);
    player.advance(history, expiry - 45);
    player.reject(flick);
    const after = player.advance(history, expiry + 60);
    expect(world.dice).toHaveLength(0);
    expect(after.moving).toBe(false);
    expect(after.wake).toBeUndefined();
  });

  it("accepts a receipt delivered before the first draw exactly once", () => {
    const { player, world, history, room } = setup();
    const flick = player.release(world.dice[0]!, 6, launch, 5100);
    const receipt = accept(flick, 2, 5110);
    history.events.push(receipt);
    player.advance(history, 5098);
    expect(world.frame).toBe(frameAt(receipt.at) + 1);
    expect(world.dice).toHaveLength(1);
    room.add(receipt);
    room.advance(world.frame);
    expect(world.snapshot()).toEqual(room.snapshot());
    expect(player.reject(flick)).toBe(false);
  });

  it("drops a prediction consumed by a reconnect snapshot and ignores a late refusal", () => {
    const { player, world, history, room } = setup();
    const flick = player.release(world.dice[0]!, 6, launch, 5100);
    player.advance(history, 5102);
    room.add(accept(flick, 2, 5220));
    room.advance(frameAt(5300));
    history.base = room.snapshot();
    player.advance(history, 5320);
    expect(player.reject(flick)).toBe(false);
    room.advance(world.frame);
    expect(world.snapshot()).toEqual(room.snapshot());
    expect(player.advance(history, 12000).moving).toBe(false);
  });

  it("recovers a gap without losing a second simultaneous release", () => {
    const { player, world, history, room } = setup();
    room.add(event(2, 5050));
    room.advance(frameAt(9000));
    history.base = room.snapshot();
    player.advance(history, 9010);
    const left = player.release(world.dice[0]!, 6, launch, 9020);
    const right = player.release(world.dice[1]!, 6, { ...launch, x: 0.8 }, 9022);
    player.advance(history, 9025);
    const a = accept(left, 3, 9050);
    const b = accept(right, 4, 9070);
    history.events = [b];
    player.advance(history, 9080);
    history.events = [a, b];
    player.advance(history, 9090);
    room.add(a);
    room.add(b);
    player.advance(history, 16000);
    room.advance(world.frame);
    expect(world.snapshot()).toEqual(room.snapshot());
  });
});
