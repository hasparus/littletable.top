import type { ArtifactCommit } from "../../src/gizmo-contract";
import type { PassKeeper } from "./bootstrap";

import { gizmoSource, type InstalledGizmo } from "../../src/gizmo-packages";
import { type GizmoAction, roomGizmos, runGizmoAction } from "./gizmo-library";

export function boardLookup(keeper: PassKeeper) {
  let known = new Map<string, InstalledGizmo>();
  let pending: AbortController | undefined;
  const listeners = new Set<() => void>();
  function notify() {
    for (const listener of listeners) listener();
  }
  function refresh() {
    pending?.abort();
    pending = undefined;
    if (listeners.size === 0) return;
    const request = new AbortController();
    pending = request;
    void roomGizmos(keeper, AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]))
      .then(
        (pieces) => {
          if (request.signal.aborted) return;
          known = new Map(pieces.map((piece) => [piece.url, known.get(piece.url) ?? piece]));
          notify();
        },
        () => {
          if (request.signal.aborted) return;
          known.clear();
          notify();
        },
      )
      .finally(() => {
        if (pending === request) pending = undefined;
      });
  }
  return {
    refresh,
    remove(url: string) {
      pending?.abort();
      known.delete(url);
      notify();
    },
    clear() {
      pending?.abort();
      pending = undefined;
      known.clear();
      notify();
    },
    async save(commit: ArtifactCommit) {
      const response = await fetch(`${keeper.room}/gizmo-state`, {
        method: "POST",
        signal: AbortSignal.timeout(12_000),
        headers: {
          Authorization: `Bearer ${await keeper.pass()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(commit),
      });
      return response.ok;
    },
    act: (action: GizmoAction) => runGizmoAction(keeper, action),
    get: (url: string) => known.get(url),
    load(url: string) {
      if (known.has(url) || pending || !gizmoSource(url)) return;
      refresh();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
