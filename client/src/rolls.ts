import type { Editor } from "tldraw";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { RollRequest } from "../../src/dice-notation";
import type { PassKeeper, Roll } from "./bootstrap";

import { EXPRESSION_ERRORS, type ExpressionError } from "../../src/dice-expression";
import { diceAreaAspect } from "./dice-area";
import { diceColor, savedDiceColor } from "./dice-color";

const LOG_LENGTH = 50;
// WARNING: Each animated tray uses its own WebGL context. Keep older results as toasts on busy boards.
const MAX_ANIMATED_ROLLS = 4;

export type RollRefusal = ExpressionError | "failed" | "too-fast";

type ActiveRoll = { roll: Roll; animate: boolean };

export type Rolls = {
  active: ActiveRoll[];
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
  const [active, setActive] = useState<ActiveRoll[]>([]);
  const seen = useRef(new Set<number>());
  const latestByPlayer = useRef(new Map<string, number>());

  // WARNING: A roll can arrive through the response, a room message, and the log. Keep each ID only once.
  const add = useCallback((rolls: Roll[], announce: boolean) => {
    const fresh: Roll[] = [];
    for (const roll of rolls) {
      if (seen.current.has(roll.id)) continue;
      seen.current.add(roll.id);
      fresh.push({ ...roll, color: savedDiceColor(roll.color) });
    }
    if (fresh.length === 0) return;
    setLog((current) => [...current, ...fresh].toSorted((a, b) => a.id - b.id).slice(-LOG_LENGTH));
    if (!announce) return;
    const arriving = new Map<string, ActiveRoll>();
    for (const roll of fresh) {
      if (roll.id <= (latestByPlayer.current.get(roll.sub) ?? 0)) continue;
      latestByPlayer.current.set(roll.sub, roll.id);
      arriving.set(roll.sub, { roll, animate: true });
    }
    if (arriving.size === 0) return;
    setActive((current) =>
      [...current.filter(({ roll }) => !arriving.has(roll.sub)), ...arriving.values()]
        .sort((a, b) => b.roll.id - a.roll.id)
        .map((entry, index) =>
          entry.animate && index >= MAX_ANIMATED_ROLLS ? { ...entry, animate: false } : entry,
        ),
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
        if (response.status === 403) {
          keeper.end("link-reset");
          return null;
        }
        if (response.status === 400 && "expression" in roll) {
          const body: { error?: unknown } | null = await response.json().catch(() => null);
          return EXPRESSION_ERRORS.find((error) => error === body?.error) ?? "failed";
        }
        if (!response.ok) throw new Error(`status ${response.status}`);
        add([(await response.json()) as Roll], true);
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
    setActive((current) => current.filter(({ roll }) => roll.id !== id));
  }, []);

  return useMemo(
    () => ({ active, log, receive, roll, settle }),
    [active, log, receive, roll, settle],
  );
}
