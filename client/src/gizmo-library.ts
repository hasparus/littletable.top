import type { GizmoAction } from "../../src/gizmo-contract";
import type { PassKeeper } from "./bootstrap";

import registry from "../../gizmos/registry.json";
import {
  type GizmoRequest,
  type GizmoDecision,
  type InstalledGizmo,
  normalizeManifest,
} from "../../src/gizmo-packages";

export type { GizmoAction } from "../../src/gizmo-contract";

export async function loadPracticeGizmo(url: string) {
  if (!registry.some((entry) => entry.url === url)) throw new Error("Unknown practice package");
  const path = url.slice(url.indexOf("/gizmos/"));
  const response = await fetch(path, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Practice package unavailable");
  const manifest = normalizeManifest(
    await response.json(),
    (asset) => new URL(asset, response.url).pathname,
  );
  return { url, manifest } satisfies InstalledGizmo;
}

export async function roomGizmos(keeper: PassKeeper, signal: AbortSignal) {
  const response = await fetch(`${keeper.room}/gizmos`, {
    signal,
    headers: { Authorization: `Bearer ${await keeper.pass()}` },
  });
  if (!response.ok) throw new Error("Gizmo gallery unavailable");
  const pieces: InstalledGizmo[] = await response.json();
  return pieces;
}

export async function installGizmo(keeper: PassKeeper, url: string) {
  const response = await fetch(`${keeper.room}/gizmos`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await keeper.pass()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!response.ok) throw new Error("Install failed");
  const piece: InstalledGizmo = await response.json();
  return piece;
}

export async function removeGizmo(keeper: PassKeeper, url: string) {
  const response = await fetch(`${keeper.room}/gizmos`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${await keeper.pass()}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ url }),
  });
  if (!response.ok) throw new Error("Remove failed");
}

export async function roomGizmoRequests(
  keeper: PassKeeper,
  signal: AbortSignal,
  pendingOnly: boolean,
) {
  if (pendingOnly) return requestPage(keeper, signal, "status=pending");
  const history: GizmoRequest[] = [];
  let before = Number.MAX_SAFE_INTEGER;
  for (;;) {
    const page = await requestPage(keeper, signal, "before=" + before);
    history.push(...page);
    if (page.length < 64) return history;
    before = page.at(-1)!.id;
  }
}

async function requestPage(keeper: PassKeeper, signal: AbortSignal, query: string) {
  const response = await fetch(`${keeper.room}/gizmo-requests?${query}`, {
    signal,
    headers: { Authorization: `Bearer ${await keeper.pass()}` },
  });
  if (!response.ok) throw new Error("Gizmo requests unavailable");
  const entries: GizmoRequest[] = await response.json();
  return entries;
}

export async function changeGizmoRequest(
  keeper: PassKeeper,
  change: GizmoDecision | { url: string },
) {
  const response = await fetch(`${keeper.room}/gizmo-requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await keeper.pass()}`, "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!response.ok) throw new Error("Gizmo request failed");
  const entry: GizmoRequest = await response.json();
  return entry;
}

export async function runGizmoAction(keeper: PassKeeper, action: GizmoAction) {
  const response = await fetch(`${keeper.room}/gizmo-actions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await keeper.pass()}`, "Content-Type": "application/json" },
    body: JSON.stringify(action),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Gizmo action failed");
}
