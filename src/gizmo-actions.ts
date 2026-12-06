import type { SQLiteSyncStorage } from "@tldraw/sync-core";
import type { TLRecord } from "@tldraw/tlschema";

import { T } from "@tldraw/validate";

import type { GizmoAction } from "./gizmo-contract";

import { pagePlacement } from "./deck";
import { roundNumber } from "./gizmo-packages";
import { gizmoProblem } from "./gizmo-requests";
import { readInstalledGizmo } from "./gizmo-store";

export { gizmoAction, type GizmoAction } from "./gizmo-contract";

type Drawing = {
  get(id: TLRecord["id"]): TLRecord | undefined;
  set(id: TLRecord["id"], value: TLRecord): void;
};

const buttonMeta = T.object({
  version: T.literal(1),
  kind: T.literal("button"),
  url: T.string,
  name: T.object({ en: T.string, pl: T.string }),
  preview: T.string,
  hits: T.integer,
  round: T.integer.optional(),
});

function buttonAt(store: Drawing, command: GizmoAction) {
  const button = store.get(command.button);
  if (button?.typeName !== "shape" || button.type !== "geo") return null;
  const { gizmo } = button.meta;
  if (!buttonMeta.isValid(gizmo)) return null;
  const placement = pagePlacement(store, button, command.page);
  return placement && !placement.isLocked ? { button, gizmo, url: gizmo.url } : null;
}

type State = { url: string; round: number; hits: number; recent: { id: string; round: number }[] };

/** Serializes actions without holding the WebSocket input gate while a rule runs. */
export class GizmoActions {
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;

  dispatch(run: () => Promise<{ round: number } | { status: number; error: string }>) {
    if (this.pending >= 16) return Promise.resolve(gizmoProblem(429, "Too many pending actions"));
    this.pending++;
    const result = this.tail.then(run);
    this.tail = result
      .catch(() => null)
      .finally(() => {
        this.pending--;
      });
    return result;
  }
}

export async function changeRound(
  drawing: Pick<SQLiteSyncStorage<TLRecord>, "transaction">,
  storage: DurableObjectStorage,
  command: GizmoAction,
  admitted: (url?: string) => boolean,
  evaluate: (source: string, round: number) => Promise<number | null>,
) {
  if (!admitted()) return gizmoProblem(403, "Forbidden");
  const target = drawing.transaction((store) => buttonAt(store, command)).result;
  if (!target) return gizmoProblem(409, "Button unavailable");
  if (!admitted(target.url)) return gizmoProblem(409, "Package removed");
  const manifest = readInstalledGizmo(storage.sql, target.url)?.manifest;
  if (manifest?.kind !== "button" || !manifest.rule) return gizmoProblem(409, "Rule unavailable");
  const key = "gizmoRule:" + command.button;
  const saved = storage.kv.get<State>(key);
  if (saved && saved.url !== target.url) return gizmoProblem(409, "Button package changed");
  const previous = saved?.recent.find((entry) => entry.id === command.id);
  if (previous) return { round: previous.round };
  const round = await evaluate(manifest.rule.source, saved?.round ?? manifest.rule.initialRound);
  if (!roundNumber.isValid(round)) return gizmoProblem(422, "Rule did not return a valid round");
  if (!admitted(target.url)) return gizmoProblem(403, "Forbidden");
  return drawing.transaction((store) => {
    const latest = buttonAt(store, command);
    if (!latest || latest.url !== target.url) return gizmoProblem(409, "Button changed");
    const hits = (saved?.hits ?? 0) + 1;
    const recent = [...(saved?.recent ?? []), { id: command.id, round }].slice(-64);
    storage.kv.put(key, { url: target.url, hits, round, recent } satisfies State);
    store.set(latest.button.id, {
      ...latest.button,
      meta: { ...latest.button.meta, gizmo: { ...latest.gizmo, hits, round } },
    });
    return { round };
  }).result;
}
