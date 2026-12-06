import type { DieKind } from "../../client/src/dice-solids";

import { hashThrow, simulate, trayOf } from "../../client/src/dice-physics";

export function hash(kinds: DieKind[], seed: number, aspect?: number): string {
  return hashThrow(simulate(kinds, seed, trayOf(aspect)));
}
