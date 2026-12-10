import type { ChatMessage } from "./chat";
import type { Roll, TrayEvent, ThrowEvent, RollRequest } from "./dice-notation";
import type { Pass } from "./pass";

import { landedFeature } from "../client/src/dice-solids";
import { DiceWorld, diceOnTray, frameAt, type TraySnapshot } from "../client/src/dice-world";
import { appendChat } from "./chat-store";
import { drawSeed, rollDie } from "./dice";
import { evaluateExpression, physicalPool } from "./dice-evaluation";
import { InvalidRoll, parseExpression } from "./dice-expression";
import { Spacing } from "./limiter";
import { LIVE_DICE_MS, MAX_DICE, MIN_ROLL_INTERVAL_MS, ROLL_LOG_LENGTH } from "./limits";

type Journal = { base: TraySnapshot; events: TrayEvent[] };
type Completion = { roll: Roll; message: ChatMessage | null };
type Notice =
  | { roll: ThrowEvent; type: "throw" }
  | { roll: Roll; type: "roll" }
  | { type: "chat"; message: ChatMessage };

const lastFrame = (roll: ThrowEvent) => frameAt(roll.at) + frameAt(LIVE_DICE_MS) - 1;

export class RoomDice {
  private spacing = new Spacing(MIN_ROLL_INTERVAL_MS);
  private world = new DiceWorld();
  private journal: Journal & { pending?: ThrowEvent[] };
  private pending = new Map<number, ThrowEvent>();
  private waiters = new Map<
    number,
    { resolve: (result: Completion) => void; reject: (error: Error) => void }
  >();
  running?: Promise<void>;

  constructor(
    private ctx: DurableObjectState,
    private announce: (event: Notice) => void,
  ) {
    const saved = ctx.storage.kv.get<Journal & { pending?: ThrowEvent[] }>("dice-tray");
    this.journal = saved ?? {
      base: this.world.snapshot(),
      events: [],
    };
    this.world.restore(this.journal.base);
    for (const roll of [...(saved?.pending ?? []), ...this.journal.events])
      if (roll.phase === "rolling") this.pending.set(roll.id, roll);
    if (
      this.journal.events.length > 0 ||
      this.pending.size > 0 ||
      this.world.dice.some((d) => !d.asleep)
    )
      this.wake();
  }

  tray(now: number) {
    const { base, events } = this.journal;
    if (events.length === 0 && this.pending.size === 0 && frameAt(now - LIVE_DICE_MS) >= base.frame)
      return { base: { id: base.id, frame: base.frame, dice: [] }, events: [], now };
    return { base, events, now };
  }

  async roll(
    pass: Pass,
    request: RollRequest,
    { chat, immediate }: { chat?: boolean; immediate?: boolean },
  ) {
    const at = Date.now();
    const expression = "expression" in request ? request.expression.trim() : undefined;
    const formula = expression === undefined ? null : parseExpression(expression);
    if (formula && "error" in formula) return formula;
    if (!this.spacing.take(pass.sub, at)) return "too-fast" as const;
    const physical = "dice" in request ? request.dice : formula ? physicalPool(formula) : null;
    const rerollOf = "rerollOf" in request ? request.rerollOf : undefined;
    const tray = diceOnTray(this.journal, at);
    let { color } = request;
    if (rerollOf) {
      const index = tray.findIndex(
        (die) => die.source.id === rerollOf.id && die.source.index === rerollOf.index,
      );
      if (index === -1) return { error: "stale-roll" } as const;
      const [picked] = tray.splice(index, 1);
      if (
        !picked ||
        physical?.length !== 1 ||
        picked.sides !== physical[0] ||
        this.pending.has(rerollOf.id)
      )
        return { error: "stale-roll" } as const;
      color = picked.color;
    }
    // WARNING: Evicting a moving die would lose its pending result.
    const displaced = Math.max(0, tray.length + (physical?.length ?? 0) - MAX_DICE * 3);
    if (tray.slice(0, displaced).some((die) => this.pending.has(die.source.id)))
      return "too-fast" as const;
    let pool: Pick<Roll, "dice" | "outcome" | "phase"> | Pick<ThrowEvent, "dice" | "phase">;
    try {
      pool = physical
        ? { phase: "rolling", dice: physical.map((sides) => ({ sides })) }
        : { ...evaluateExpression(formula!, rollDie), phase: "virtual" };
    } catch (error) {
      if (error instanceof InvalidRoll) return { error: error.reason };
      throw error;
    }
    const { storage } = this.ctx;
    const { sql } = storage;
    const seed = drawSeed();
    const { sub, name } = pass;
    const accepted = storage.transactionSync(() => {
      const outcome = "outcome" in pool ? pool.outcome : undefined;
      const { id } = sql
        .exec(
          "INSERT INTO rolls (at, sub, name, dice, seed, expression, outcome, chat, color, phase) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
          at,
          sub,
          name,
          JSON.stringify(pool.dice),
          seed,
          expression ?? null,
          outcome ? JSON.stringify(outcome) : null,
          chat ? 1 : null,
          color ?? null,
          pool.phase ?? null,
        )
        .one();
      const roll: TrayEvent = { id: Number(id), at, sub, name, seed, ...pool };
      if (expression !== undefined) roll.expression = expression;
      if (color) roll.color = color;
      if (request.aspect !== undefined) roll.aspect = request.aspect;
      if ("launch" in request && request.launch) roll.launch = request.launch;
      if (rerollOf) roll.rerollOf = rerollOf;
      if (chat) roll.chat = true;
      storage.kv.put("dice-tray", { ...this.journal, events: [...this.journal.events, roll] });
      return roll.phase === "rolling" ? { roll, message: null } : this.record(roll);
    });
    const { roll } = accepted;
    this.journal.events.push(roll);
    if (roll.phase === "rolling") {
      this.pending.set(roll.id, roll);
      const completion = immediate
        ? { roll, message: null }
        : new Promise<Completion>((resolve, reject) =>
            this.waiters.set(roll.id, { resolve, reject }),
          );
      this.announce({ type: "throw", roll });
      this.wake();
      return completion;
    }
    this.publish({ roll, message: accepted.message });
    this.wake();
    return { roll, message: accepted.message };
  }

  private record(roll: Roll) {
    const { sql } = this.ctx.storage;
    sql.exec(
      "DELETE FROM rolls WHERE id <= (SELECT MAX(id) FROM rolls) - ? AND phase IS NOT 'rolling'",
      ROLL_LOG_LENGTH,
    );
    const message =
      roll.chat && roll.expression !== undefined && roll.outcome
        ? appendChat(sql, {
            at: roll.at,
            sub: roll.sub,
            name: roll.name,
            text: roll.expression,
            diceTotal: roll.outcome.total,
          })
        : null;
    return { roll, message };
  }

  private publish(result: Completion) {
    this.announce({ type: "roll", roll: result.roll });
    if (result.message) this.announce({ type: "chat", message: result.message });
  }

  private wake() {
    if (this.running) return this.running;
    this.running = this.simulate()
      .catch((error: Error) => {
        this.world.restore(this.journal.base);
        for (const waiter of this.waiters.values()) waiter.reject(error);
        this.waiters.clear();
        throw error;
      })
      .finally(() => {
        this.running = undefined;
      });
    this.ctx.waitUntil(this.running);
    return this.running;
  }

  private settle(event: ThrowEvent, bodies: DiceWorld["dice"]) {
    const { phase: _phase, ...launch } = event;
    const roll: Roll = {
      ...launch,
      dice: bodies.map((d, i) => ({
        sides: event.dice[i]!.sides,
        value: landedFeature(d.solid, d.rotation).value,
      })),
    };
    if (roll.expression) {
      const formula = parseExpression(roll.expression);
      if ("error" in formula) throw new Error("Invalid stored expression");
      let i = 0;
      const result = evaluateExpression(formula, () => roll.dice[i++]!.value);
      roll.dice = result.dice;
      roll.outcome = result.outcome;
      for (const [i, die] of bodies.entries()) die.kept = result.outcome.kept[i]!;
    }
    this.ctx.storage.sql.exec(
      "UPDATE rolls SET dice=?,outcome=?,phase=NULL WHERE id=?",
      JSON.stringify(roll.dice),
      roll.outcome ? JSON.stringify(roll.outcome) : null,
      roll.id,
    );
    return this.record(roll);
  }

  private async simulate() {
    const { world, journal } = this;
    let index = 0;
    for (;;) {
      // WARNING: Long synchronous replays block admission of other players’ rolls.
      await scheduler.wait(world.frame < frameAt(Date.now()) - 3 ? 0 : 32);
      const now = frameAt(Date.now());
      const next = journal.events[index];
      const moving = world.dice.some((d) => !d.asleep);
      const target = Math.min(
        now,
        next ? frameAt(next.at) : now,
        moving ? world.frame + 3 : Infinity,
      );
      const active = [...this.pending.values()].filter((r) => r.id <= world.id);
      // WARNING: A perpetually disturbed roll leaves the tray at its lifetime limit. Read its last visible pose before eviction.
      world.advance(Math.min(target, ...active.map(lastFrame)));
      const finished: { event: ThrowEvent; bodies: DiceWorld["dice"] }[] = [];
      for (const event of active) {
        const bodies = world.dice.filter((die) => die.source.id === event.id);
        if (bodies.length !== event.dice.length) throw new Error("Missing in-flight die");
        if (world.frame >= lastFrame(event) || bodies.every((body) => body.asleep))
          finished.push({ event, bodies });
      }
      const idle = !next && !world.dice.some((d) => !d.asleep);
      if (finished.length > 0 || index >= 8 || idle) {
        const ids = new Set(finished.map(({ event }) => event.id));
        const { results, snapshot } = this.ctx.storage.transactionSync(() => {
          const results = finished.map(({ event, bodies }) => this.settle(event, bodies));
          const snapshot = {
            base: world.snapshot(),
            events: journal.events.slice(index),
            pending: [...this.pending.values()].filter((r) => r.id <= world.id && !ids.has(r.id)),
          };
          this.ctx.storage.kv.put("dice-tray", snapshot);
          return { results, snapshot };
        });
        Object.assign(journal, snapshot);
        index = 0;
        for (const result of results) {
          this.pending.delete(result.roll.id);
          this.waiters.get(result.roll.id)?.resolve(result);
          this.waiters.delete(result.roll.id);
          this.publish(result);
        }
      }
      if (next && world.frame >= frameAt(next.at)) {
        world.add(next);
        index++;
        continue;
      }
      if (idle) return;
    }
  }
}
