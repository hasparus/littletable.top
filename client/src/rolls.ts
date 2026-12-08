import type { Editor } from "tldraw";

import { unlock } from "cuelume";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { RollRequest } from "../../src/dice-notation";
import type { PassKeeper, Roll } from "./bootstrap";
import type { TraySnapshot } from "./dice-world";

import { EXPRESSION_ERRORS, type ExpressionError } from "../../src/dice-expression";
import { LIVE_DICE_MS } from "../../src/limits";
import { diceAreaAspect } from "./dice-area";
import { diceColor, savedDiceColor } from "./dice-color";
import { gizmoSoundsEnabled } from "./gizmo-feedback";
type TrayHistory = { base: TraySnapshot; events: Roll[]; now: number };
export type BoardTray = {
  base: TraySnapshot;
  events: Roll[];
  serverTime: number;
  received: number;
};
const LOG_LENGTH = 50;
export type RollRefusal = ExpressionError | "failed" | "too-fast";

export type Rolls = {
  active: Roll[];
  tray: BoardTray | null;
  refreshTray: () => void;
  log: Roll[];
  receive: (message: unknown) => void;
  roll: (roll: RollRequest) => Promise<RollRefusal | null>;
  settle: (id: number) => void;
};

const isRollMessage = (message: unknown): message is { roll: Roll; type: "roll" } =>
  typeof message === "object" &&
  message !== null &&
  (message as { type?: unknown }).type === "roll" &&
  typeof (message as { roll?: { id?: unknown } }).roll?.id === "number";

export function useRolls(keeper: PassKeeper, editor: Editor | null): Rolls {
  const [log, setLog] = useState<Roll[]>([]);
  const [active, setActive] = useState<Roll[]>([]);
  const [tray, setTray] = useState<BoardTray | null>(null);
  const lastSync = useRef(-Infinity);
  const seen = useRef(new Set<number>());
  const latestByPlayer = useRef(new Map<string, number>());

  // WARNING: A roll can arrive through the response, a room message, and the log. Keep each ID only once.
  const add = useCallback((rolls: Roll[], announce: boolean) => {
    const received = performance.now();
    const records = rolls.map((roll) => ({ ...roll, color: savedDiceColor(roll.color) }));
    setLog((current) => {
      const log = new Map(current.map((roll) => [roll.id, roll]));
      for (const roll of records) log.set(roll.id, roll);
      return [...log.values()].sort((a, b) => a.id - b.id).slice(-LOG_LENGTH);
    });
    if (!announce) return;
    const fresh = records.filter((roll) => !seen.current.has(roll.id));
    if (fresh.length === 0) return;
    for (const roll of fresh) seen.current.add(roll.id);
    setTray((previous) => {
      const current = previous ?? {
        base: { id: 0, frame: 0, dice: [] },
        events: [],
        serverTime: fresh[0]!.at,
        received,
      };
      const events = new Map(current.events.map((roll) => [roll.id, roll]));
      for (const roll of fresh) if (roll.id > current.base.id) events.set(roll.id, roll);
      return { ...current, events: [...events.values()].sort((a, b) => a.id - b.id) };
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
      const response = await request("/rolls?tray=1");
      if (!response.ok) return;
      const { base, events, now } = (await response.json()) as TrayHistory;
      const received = performance.now();
      if (!base || !Array.isArray(events) || now < lastSync.current) return;
      lastSync.current = now;
      const last = events.at(-1)?.id ?? base.id;
      setTray((current) => {
        const newer =
          current?.events.filter((roll) => roll.id > last && roll.at + LIVE_DICE_MS > now) ?? [];
        return { base, events: [...events, ...newer], serverTime: now, received };
      });
    } catch (error) {
      console.error("board: dice tray did not load", error);
    }
  }, [request]);

  useEffect(() => {
    if (!tray) return;
    const latest = tray.events.at(-1);
    if (!latest) return;
    const age = tray.serverTime + performance.now() - tray.received - latest.at;
    const timer = setTimeout(
      () => {
        setTray((current) =>
          current === tray
            ? { ...tray, base: { id: latest.id, frame: 0, dice: [] }, events: [] }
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
        tray.events.some(
          (r, i) =>
            (i > 0 && r.id !== tray.events[i - 1]!.id + 1) ||
            (i === 0 && tray.base.id !== 0 && r.id !== tray.base.id + 1),
        ))
    ) {
      const timer = setTimeout(() => void refreshTray(), 150);
      return () => clearTimeout(timer);
    }
  }, [refreshTray, tray]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await request("/rolls");
        if (cancelled) return;
        if (response.status === 403) return keeper.end("link-reset");
        if (!response.ok) throw new Error(`status ${response.status}`);
        add((await response.json()) as Roll[], false);
      } catch (error) {
        console.error("board: roll log did not load", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [add, keeper, request]);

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
          headers: { "Content-Type": "application/json" },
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
        const accepted: Roll = await response.json();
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
      if (isRollMessage(message)) add([message.roll], true);
    },
    [add],
  );
  const settle = useCallback((id: number) => {
    setActive((current) => current.filter((roll) => roll.id !== id));
  }, []);

  return useMemo(
    () => ({ active, tray, refreshTray, log, receive, roll, settle }),
    [active, tray, refreshTray, log, receive, roll, settle],
  );
}
