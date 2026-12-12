import type { Editor } from "tldraw";

import { T } from "@tldraw/validate";
import { unlock } from "cuelume";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { PassKeeper, Roll } from "./bootstrap";
import type { TraySnapshot } from "./dice-world";

import { EXPRESSION_ERRORS, type ExpressionError } from "../../src/dice-expression";
import { sequence, type RollRequest, type TrayEvent } from "../../src/dice-notation";
import { LIVE_DICE_MS } from "../../src/limits";
import { diceAreaAspect } from "./dice-area";
import { diceColor, savedDiceColor } from "./dice-color";
import { gizmoSoundsEnabled } from "./gizmo-feedback";
import { FPS } from "./table-physics";
type TrayHistory = Pick<BoardTray, "base" | "events" | "pending"> & { now: number };
export type BoardTray = {
  base: TraySnapshot;
  events: TrayEvent[];
  pending?: number[];
  serverTime: number;
  received: number;
};
const rollError = T.object({
  type: T.literal("roll-error"),
  id: T.nonZeroInteger,
  name: T.string,
  error: T.literalEnum(...EXPRESSION_ERRORS),
});
const LOG_LENGTH = 50;
export type RollRefusal = ExpressionError | "failed" | "too-fast";

export type Rolls = {
  active: Roll[];
  failure: { id: number; error: ExpressionError; name: string } | null;
  tray: BoardTray | null;
  refreshTray: () => void;
  log: Roll[];
  receive: (message: unknown) => void;
  roll: (roll: RollRequest) => Promise<RollRefusal | null>;
  settle: (id: number) => void;
};

const isRollMessage = (message: unknown): message is { roll: TrayEvent; type: "roll" | "throw" } =>
  typeof message === "object" &&
  message !== null &&
  ["roll", "throw"].includes(String((message as { type?: unknown }).type)) &&
  typeof (message as { roll?: { id?: unknown } }).roll?.id === "number";

export function useRolls(keeper: PassKeeper, editor: Editor | null): Rolls {
  const [failure, setFailure] = useState<Rolls["failure"]>(null);
  const [log, setLog] = useState<Roll[]>([]);
  const [active, setActive] = useState<Roll[]>([]);
  const [tray, setTray] = useState<BoardTray | null>(null);
  const lastSync = useRef(-Infinity);
  const seen = useRef(new Set<number>());
  const latestByPlayer = useRef(new Map<string, number>());

  // WARNING: A roll can arrive through the response, a room message, and the log. Keep each ID only once.
  const add = useCallback((rolls: TrayEvent[], announce: boolean) => {
    const received = performance.now();
    const records = rolls.map((roll) => ({ ...roll, color: savedDiceColor(roll.color) }));
    const finished = records.filter((r) => r.phase !== "rolling");
    if (finished.length > 0)
      setLog((current) => {
        const log = new Map(current.map((roll) => [roll.id, roll]));
        for (const roll of finished) log.set(roll.id, { ...log.get(roll.id), ...roll });
        return [...log.values()].sort((a, b) => a.id - b.id).slice(-LOG_LENGTH);
      });
    if (!announce || records.length === 0) return;
    const fresh = finished.filter((roll) => !seen.current.has(roll.id));
    for (const roll of fresh) seen.current.add(roll.id);
    setTray((previous) => {
      const current = previous ?? {
        base: { id: 0, frame: 0, dice: [] },
        events: [],
        serverTime: records[0]!.at,
        received,
      };
      const events = new Map(current.events.map((roll) => [sequence(roll), roll]));
      for (const roll of records) {
        if (
          sequence(roll) <= current.base.id ||
          (roll.phase === "rolling" &&
            events.get(sequence(roll))?.phase !== "rolling" &&
            events.has(sequence(roll)))
        )
          continue;
        events.set(sequence(roll), roll);
      }
      return { ...current, events: [...events.values()].sort((a, b) => sequence(a) - sequence(b)) };
    });
    const arriving = new Map<string | number, Roll>();
    for (const roll of fresh) {
      if (roll.rerollOf !== undefined) {
        arriving.set(roll.id, roll);
        continue;
      }
      if (roll.id <= (latestByPlayer.current.get(roll.sub) ?? 0)) continue;
      latestByPlayer.current.set(roll.sub, roll.id);
      arriving.set(roll.sub, roll);
    }
    if (arriving.size === 0) return;
    setActive((current) =>
      [
        ...current.filter((roll) => roll.rerollOf !== undefined || !arriving.has(roll.sub)),
        ...arriving.values(),
      ].sort((a, b) => b.id - a.id),
    );
  }, []);

  const request = useCallback(
    async (path: string, init: RequestInit = {}) =>
      fetch(`${keeper.room}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${await keeper.pass()}`, ...init.headers },
      }),
    [keeper],
  );

  const refreshTray = useCallback(async () => {
    try {
      const [response, history] = await Promise.all([request("/rolls?tray=1"), request("/rolls")]);
      if (history.status === 403) return keeper.end("link-reset");
      if (history.ok) add((await history.json()) as Roll[], false);
      if (!response.ok) return;
      const { base, events, now, pending } = (await response.json()) as TrayHistory;
      const received = performance.now();
      if (!base || !Array.isArray(events) || now < lastSync.current) return;
      lastSync.current = now;
      setTray((current) => {
        const merged = new Map(events.map((r) => [sequence(r), r]));
        for (const roll of current?.events ?? []) {
          if (sequence(roll) <= base.id || roll.at + LIVE_DICE_MS <= now) continue;
          if (!merged.has(sequence(roll)) || roll.phase !== "rolling")
            merged.set(sequence(roll), roll);
        }
        return {
          base,
          events: [...merged.values()].sort((a, b) => sequence(a) - sequence(b)),
          pending,
          serverTime: now,
          received,
        };
      });
    } catch (error) {
      console.error("board: dice tray did not load", error);
    }
  }, [add, keeper, request]);

  useEffect(() => {
    if (!tray) return;
    const latest = tray.events.at(-1);
    const newest = tray.base.dice.at(-1);
    const at = latest?.at ?? (newest && (newest.born * 1000) / FPS);
    if (at === undefined) return;
    const age = tray.serverTime + performance.now() - tray.received - at;
    const timer = setTimeout(
      () => {
        setTray((current) =>
          current === tray
            ? {
                ...tray,
                base: { id: latest ? sequence(latest) : tray.base.id, frame: 0, dice: [] },
                events: [],
              }
            : current,
        );
      },
      Math.max(100, LIVE_DICE_MS - age + 1),
    );
    return () => clearTimeout(timer);
  }, [tray]);
  useEffect(() => {
    if (
      tray &&
      (tray.events.length > 32 ||
        log.some(
          (r) =>
            r.lastThrow &&
            r.lastThrow > (tray.events.length > 0 ? sequence(tray.events.at(-1)!) : tray.base.id),
        ) ||
        tray.events.some(
          (r, i) =>
            (i > 0 && sequence(r) !== sequence(tray.events[i - 1]!) + 1) ||
            (i === 0 && sequence(r) !== tray.base.id + 1),
        ))
    ) {
      const timer = setTimeout(() => void refreshTray(), 150);
      return () => clearTimeout(timer);
    }
  }, [log, refreshTray, tray]);
  const roll = useCallback(
    async (roll: RollRequest): Promise<RollRefusal | null> => {
      // WARNING: Mobile browsers need the gesture before the first delayed table impact.
      if (navigator.maxTouchPoints > 0 && gizmoSoundsEnabled()) void unlock();
      try {
        const response = await request("/roll", {
          body: JSON.stringify({
            ...roll,
            aspect: "aspect" in roll ? roll.aspect : diceAreaAspect(),
            color: diceColor(editor),
          }),
          headers: { "Content-Type": "application/json", Prefer: "respond-async" },
          method: "POST",
        });
        if (response.status === 429) return "too-fast";
        if (response.status === 409) return "failed";
        if (response.status === 403) {
          keeper.end("link-reset");
          return null;
        }
        if (response.status === 400 && "expression" in roll) {
          const body: { error?: unknown } | null = await response.json().catch(() => null);
          return EXPRESSION_ERRORS.find((error) => error === body?.error) ?? "failed";
        }
        if (!response.ok) throw new Error(`status ${response.status}`);
        const accepted: TrayEvent = await response.json();
        add([accepted], true);
        return null;
      } catch (error) {
        console.error("board: roll failed", error);
        return "failed";
      }
    },
    [add, editor, keeper, request],
  );

  const receive = useCallback(
    (message: unknown) => {
      if (isRollMessage(message)) {
        if (message.type === "throw") setFailure(null);
        add([message.roll], true);
      } else if (rollError.isValid(message)) {
        setFailure(message);
        void refreshTray();
      }
    },
    [add, refreshTray],
  );
  const settle = useCallback((id: number) => {
    setActive((current) => current.filter((roll) => roll.id !== id));
  }, []);

  return useMemo(
    () => ({ active, failure, tray, refreshTray, log, receive, roll, settle }),
    [active, failure, tray, refreshTray, log, receive, roll, settle],
  );
}
