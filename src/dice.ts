import { T } from "@tldraw/validate";

import type { DiceLaunch } from "./dice-notation";
import type { Json } from "./json";

import { DIE_SIDES, MAX_DICE, MAX_TRAY_ASPECT, MIN_TRAY_ASPECT } from "./limits";

export { rollDie } from "./roll-die";
export type { Roll } from "./dice-notation";

export function parsePool(body: unknown): number[] | null {
  const dice = (body as { dice?: unknown } | null)?.dice;
  if (!Array.isArray(dice) || dice.length === 0 || dice.length > MAX_DICE) return null;
  const sides: readonly number[] = DIE_SIDES;
  return dice.every((die) => sides.includes(die)) ? dice : null;
}

const fraction = (n: unknown): n is number => typeof n === "number" && Math.abs(n) <= 1;

export function parseLaunch(value: unknown): DiceLaunch | null {
  if (typeof value !== "object" || value === null) return null;
  const { vx, vz, x, z } = value as Partial<DiceLaunch>;
  return fraction(vx) && fraction(vz) && fraction(x) && fraction(z) ? { vx, vz, x, z } : null;
}

const rollSource = T.object({ id: T.nonZeroInteger, index: T.positiveInteger });

export function parseRollSource(value: Json) {
  return rollSource.isValid(value) && Number.isSafeInteger(value.id) && value.index < MAX_DICE
    ? value
    : null;
}

/**
 * Reads the thrower's width-to-height ratio, which shapes the dice tray. Returns nothing when the
 * ratio is absent and null when it is not a number within bounds.
 */
export function parseAspect(value: Json | undefined) {
  if (value === undefined) return;
  const aspect = Number.isFinite(value) ? Number(value) : Number.NaN;
  return aspect >= MIN_TRAY_ASPECT && aspect <= MAX_TRAY_ASPECT ? aspect : null;
}

/** The resolved pen stroke is shared as a six-digit RGB color. */
export function parseDiceColor(value: Json | undefined) {
  if (value === undefined) return;
  return T.string.isValid(value) && /^#[0-9a-f]{6}$/iu.test(value) ? value : null;
}

/** Draws an animation seed independently of the dice values. */
export function drawSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}

export function addRollColumns(sql: SqlStorage) {
  const columns = new Set(
    sql
      .exec("SELECT name FROM pragma_table_info('rolls')")
      .toArray()
      .map(({ name }) => name),
  );
  if (!columns.has("color")) sql.exec("ALTER TABLE rolls ADD COLUMN color TEXT");
  if (!columns.has("seed")) sql.exec("ALTER TABLE rolls ADD COLUMN seed INTEGER");
  if (!columns.has("expression")) sql.exec("ALTER TABLE rolls ADD COLUMN expression TEXT");
  if (!columns.has("outcome")) sql.exec("ALTER TABLE rolls ADD COLUMN outcome TEXT");
  if (!columns.has("chat")) sql.exec("ALTER TABLE rolls ADD COLUMN chat INTEGER");
  if (!columns.has("reroll_of")) sql.exec("ALTER TABLE rolls ADD COLUMN reroll_of INTEGER");
  if (!columns.has("reroll_index")) sql.exec("ALTER TABLE rolls ADD COLUMN reroll_index INTEGER");
}
