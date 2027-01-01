import type { Die, Outcome } from "./dice-evaluation";
import type { ExpressionError } from "./dice-expression";

import { DIE_SIDES, MAX_DICE } from "./limits";

export const MAX_EXPRESSION_LENGTH = 256;
export const MAX_MODIFIER = 1000;

/** Release point and velocity, each expressed relative to the tray. */
export type DiceLaunch = { vx: number; vz: number; x: number; z: number };
export type RollSource = { id: number; index: number };
export type RollError = ExpressionError | "stale-roll";

export type Roll = {
  /** The thrower's width-to-height ratio, which shapes the tray. It is omitted from history. */
  aspect?: number;
  phase?: "virtual";
  /** Position in the tray journal. Bonus throws share a roll ID and have their own journal positions. */
  seq?: number;
  /** Initial pool of a physical expression that can request more draws. */
  initial?: number[];
  lastThrow?: number;
  color?: string;
  at: number;
  chat?: true;
  dice: Die[];
  outcome?: Outcome;
  expression?: string;
  id: number;
  /** The live throw's release state. It is omitted from history. */
  launch?: DiceLaunch;
  name: string;
  /** The live die that this throw picked up. History retains both results. */
  rerollOf?: RollSource;
  /** The shared animation seed. Existing rolls without a saved seed use null. */
  seed: number | null;
  sub: string;
};

/** No face value exists until the shared tray settles. */
export type ThrowEvent = Omit<Roll, "dice" | "phase" | "outcome"> & {
  dice: { sides: number }[];
  phase: "rolling";
  offset?: number;
  parent?: number;
  evict?: RollSource;
  outcome?: never;
};
export type TrayEvent = Roll | ThrowEvent;
export const sequence = (event: TrayEvent) => event.seq ?? event.id;

export type RollRequest = (
  | { dice: number[]; launch?: DiceLaunch; rerollOf?: RollSource }
  | { expression: string }
) & {
  aspect?: number;
  color?: string;
};

type Rule = { count: number; kind: "dh" | "dl" | "kh" | "kl" };
type Group = { count: number; rule: Rule | null; sides: number };
export type Notation = { groups: Group[]; modifier: number | null };
export type NotationError = "count" | "length" | "modifier" | "rule" | "sides" | "syntax";

export type RollResult = {
  kept: boolean[];
  notation: Notation | null;
  total: number;
};

const GROUP = /^(\d*)[dk](\d+)(?:(kh|kl|dh|dl|k)(\d+))?\s*/iu;
const SIGNED_NUMBER = /^([+−-])\s*(\d+)\s*$/u;
const SIDES: readonly number[] = DIE_SIDES;

export function canAnimate(roll: TrayEvent) {
  if (roll.phase === "rolling" || roll.initial) return true;
  return (
    roll.phase !== "virtual" &&
    roll.dice.length > 0 &&
    roll.dice.length <= MAX_DICE &&
    roll.dice.every(
      ({ fate, sides, value }) => !fate && SIDES.includes(sides) && value >= 1 && value <= sides,
    )
  );
}

export function parseNotation(expression: string): Notation | NotationError {
  if (expression.length > MAX_EXPRESSION_LENGTH) return "length";
  const groups: Group[] = [];
  let dice = 0;
  let remaining = expression.trim();
  for (;;) {
    const group = GROUP.exec(remaining);
    if (group === null) return "syntax";
    const [match, countText, sidesText, ruleText, ruleCountText] = group;
    const count = countText === "" ? 1 : Number(countText);
    const sides = Number(sidesText);
    if (count === 0 || dice + count > MAX_DICE) return "count";
    if (!SIDES.includes(sides)) return "sides";

    const kind = ruleText?.toLowerCase();
    const ruleCount = Number(ruleCountText);
    if (kind !== undefined && (ruleCount === 0 || ruleCount > count)) return "rule";
    const rule =
      kind === undefined
        ? null
        : { count: ruleCount, kind: kind === "k" ? "kh" : (kind as Rule["kind"]) };
    groups.push({ count, rule, sides });
    dice += count;

    remaining = remaining.slice(match.length);
    if (remaining === "") return { groups, modifier: null };
    const bonus = SIGNED_NUMBER.exec(remaining);
    if (bonus !== null) {
      const modifier = Number(bonus[2]) * (bonus[1] === "+" ? 1 : -1);
      return Math.abs(modifier) <= MAX_MODIFIER ? { groups, modifier } : "modifier";
    }
    if (!remaining.startsWith("+")) return "syntax";
    remaining = remaining.slice(1).trimStart();
  }
}

export function notationPool(notation: Notation): number[] {
  return notation.groups.flatMap(({ count, sides }) => Array.from({ length: count }, () => sides));
}

export function legacyNotation(expression: string) {
  const parsed = parseNotation(expression);
  return typeof parsed === "string" ? null : parsed;
}

export function rollResult(roll: {
  dice: readonly { value: number }[];
  expression?: string;
  outcome?: Outcome;
}): RollResult {
  const notation = roll.expression === undefined ? null : legacyNotation(roll.expression);
  if (roll.outcome !== undefined) return { ...roll.outcome, notation };
  const kept = roll.dice.map(() => true);
  let offset = 0;
  for (const { count, rule } of notation?.groups ?? []) {
    if (rule !== null) {
      const drop = rule.kind === "dh" || rule.kind === "dl";
      const high = rule.kind === "kh" || rule.kind === "dl";
      const keepCount = drop ? count - rule.count : rule.count;
      // WARNING: Keep and drop rules must select the same dice on a tie, favoring earlier rolls.
      const ranked = roll.dice
        .slice(offset, offset + count)
        .map(({ value }, index) => ({ index: offset + index, value }))
        .sort((a, b) => (high ? b.value - a.value : a.value - b.value) || a.index - b.index);
      for (const { index } of ranked.slice(keepCount)) kept[index] = false;
    }
    offset += count;
  }
  const total = roll.dice.reduce(
    (sum, { value }, index) => sum + (kept[index] ? value : 0),
    notation?.modifier ?? 0,
  );
  return { kept, notation, total };
}

/** The names of the kept dice, or null when the total says more than the names do. */
export function namedResult(
  dice: readonly Die[],
  { kept, total }: Pick<Outcome, "kept" | "total">,
) {
  const counted = dice.filter((_, index) => kept[index]);
  const sum = counted.reduce((all, { value }) => all + value, 0);
  const names = counted.flatMap(({ name }) => name ?? []);
  return names.length > 0 && names.length === counted.length && sum === total
    ? names.join(", ")
    : null;
}
