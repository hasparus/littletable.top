import type { ChatMessage } from "./chat";
import type { Roll, TrayEvent, ThrowEvent, RollRequest } from "./dice-notation";
import type { Pass } from "./pass";

import { landedFeature } from "../client/src/dice-solids";
import { DiceWorld, diceOnTray, frameAt, type TraySnapshot } from "../client/src/dice-world";
import { appendChat } from "./chat-store";
import { drawSeed, rollDie } from "./dice";
import {
  evaluateExpression,
  physicalPool,
  hasPhysicalExplosion,
  physicalExpression,
} from "./dice-evaluation";
import { InvalidRoll, parseExpression, type ExpressionError } from "./dice-expression";
import { namedResult, sequence } from "./dice-notation";
import { Spacing } from "./limiter";
import { LIVE_DICE_MS, MAX_DICE, MIN_ROLL_INTERVAL_MS, ROLL_LOG_LENGTH } from "./limits";

type Journal = { base: TraySnapshot; events: TrayEvent[] };
type Pending = ThrowEvent & { chain?: { origin: ThrowEvent; faces: number[] } };
type Failure = { error: ExpressionError };
type Completion = { roll: Roll; message: ChatMessage | null };
type Notice =
  | { roll: ThrowEvent; type: "throw" }
  | { roll: Roll; type: "roll" }
  | { type: "chat"; message: ChatMessage }
  | { type: "roll-error"; id: number; error: ExpressionError; name: string };

const lastFrame = (roll: ThrowEvent) => frameAt(roll.at) + frameAt(LIVE_DICE_MS) - 1;

export class RoomDice {
  private spacing = new Spacing(MIN_ROLL_INTERVAL_MS);
  private world = new DiceWorld();
  private journal: Journal & { pending?: Pending[] };
  private pending = new Map<number, Pending>();
  private waiters = new Map<
    number,
    { resolve: (result: Completion | Failure) => void; reject: (error: Error) => void }
  >();
  running?: Promise<void>;

  constructor(
    private ctx: DurableObjectState,
    private announce: (event: Notice) => void,
  ) {
    const saved = ctx.storage.kv.get<Journal & { pending?: Pending[] }>("dice-tray");
    this.journal = saved ?? {
      base: this.world.snapshot(),
      events: [],
    };
    this.world.restore(this.journal.base);
    for (const roll of [...this.journal.events, ...(saved?.pending ?? [])])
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
    return { base, events, now, pending: [...this.pending.keys()] };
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
    const chain = formula && hasPhysicalExplosion(formula) ? physicalExpression(formula, []) : null;
    if (chain && "error" in chain) return chain;
    const initial =
      chain && "next" in chain ? Array.from({ length: chain.count }, () => chain.next) : undefined;
    const physical =
      "dice" in request ? request.dice : (initial ?? (formula ? physicalPool(formula) : null));
    const rerollOf = "rerollOf" in request ? request.rerollOf : undefined;
    const tray = diceOnTray(this.journal, at);
    let { color } = request;
    let flickSeed: number | undefined;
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
      if ("launch" in request && request.launch) flickSeed = picked.flickSeed;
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
    const seed = flickSeed ?? drawSeed();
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
      const last = this.journal.events.at(-1);
      const seq = Math.max(roll.id, (last ? sequence(last) : this.journal.base.id) + 1);
      if (seq !== roll.id) roll.seq = seq;
      if (initial) roll.initial = initial;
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
        : new Promise<Completion | Failure>((resolve, reject) =>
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
            diceNames: namedResult(roll.dice, roll.outcome) ?? undefined,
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

  private settle(event: Pending, bodies: DiceWorld["dice"], events: TrayEvent[]) {
    const { phase: _phase, ...launch } = event.chain?.origin ?? event;
    const dice = bodies.map((d) => ({
      sides: Number(d.solid.kind.slice(1)),
      value: landedFeature(d.solid, d.rotation).value,
    }));
    const roll: Roll = { ...launch, dice };
    if (roll.expression) {
      const formula = parseExpression(roll.expression);
      if ("error" in formula) throw new Error("Invalid stored expression");
      const faces = [...(event.chain?.faces ?? []), ...dice.map((d) => d.value)];
      const result = physicalExpression(formula, faces);
      if ("error" in result) {
        this.ctx.storage.sql.exec("DELETE FROM rolls WHERE id=?", roll.id);
        return result;
      }
      if ("next" in result) {
        const last = events.at(-1);
        const at = Math.max(Date.now(), last?.at ?? event.at);
        const tray = diceOnTray({ base: this.world.snapshot(), events }, at);
        const seq = (last ? sequence(last) : this.world.id) + 1;
        const space = MAX_DICE * 3 - tray.length;
        const count = Math.min(result.count, Math.max(1, space));
        const bonus: ThrowEvent = {
          ...launch,
          phase: "rolling",
          at,
          seed: drawSeed(),
          seq,
          offset: faces.length,
          parent: result.parent,
          dice: Array.from({ length: count }, () => ({ sides: result.next })),
        };
        if (space <= 0) {
          const scored = tray.find(
            (d) => d.source.id === roll.id || !this.pending.has(d.source.id),
          );
          if (!scored) {
            this.ctx.storage.sql.exec("DELETE FROM rolls WHERE id=?", roll.id);
            return { error: "limit" } as const;
          }
          bonus.evict = scored.source;
        }
        const chain = { origin: event.chain?.origin ?? event, faces };
        events.push(bonus);
        return { bonus, chain };
      }
      roll.dice = result.dice;
      roll.outcome = result.outcome;
      if (event.chain) roll.lastThrow = sequence(event);
      const kept = result.outcome.physicalKept ?? result.outcome.kept;
      for (const die of this.world.dice)
        if (die.source.id === roll.id) die.kept = kept[die.source.index] !== false;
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
      const active = [...this.pending.values()].filter((r) => sequence(r) <= world.id);
      // WARNING: A perpetually disturbed roll leaves the tray at its lifetime limit. Read its last visible pose before eviction.
      world.advance(Math.min(target, ...active.map(lastFrame)));
      const finished: { event: Pending; bodies: DiceWorld["dice"] }[] = [];
      for (const event of active) {
        const bodies = world.dice.filter(
          (die) => die.source.id === event.id && die.source.index >= (event.offset ?? 0),
        );
        if (bodies.length !== event.dice.length) throw new Error("Missing in-flight die");
        if (world.frame >= lastFrame(event) || bodies.every((body) => body.asleep))
          finished.push({ event, bodies });
      }
      const idle = !next && !world.dice.some((d) => !d.asleep);
      if (finished.length > 0 || index >= 8 || idle) {
        const pending = new Map(this.pending);
        const { results, snapshot } = this.ctx.storage.transactionSync(() => {
          const events = journal.events.slice(index);
          const results = finished.map(({ event, bodies }) => {
            const result = this.settle(event, bodies, events);
            if ("bonus" in result && result.bonus)
              pending.set(event.id, { ...result.bonus, chain: result.chain });
            else pending.delete(event.id);
            return { event, result };
          });
          const snapshot = { events, base: world.snapshot(), pending: [...pending.values()] };
          this.ctx.storage.kv.put("dice-tray", snapshot);
          return { results, snapshot };
        });
        Object.assign(journal, snapshot);
        this.pending = pending;
        index = 0;
        for (const { event, result } of results) {
          if ("bonus" in result && result.bonus) {
            this.announce({ type: "throw", roll: result.bonus });
            continue;
          }
          if ("error" in result && result.error)
            this.announce({
              type: "roll-error",
              id: event.id,
              name: event.name,
              error: result.error,
            });
          else if ("roll" in result) this.publish(result);
          this.waiters.get(event.id)?.resolve(result);
          this.waiters.delete(event.id);
        }
      }
      if (next && world.frame >= frameAt(next.at)) {
        world.add(next);
        index++;
        continue;
      }
      if (idle && journal.events.length === 0) return;
    }
  }
}
