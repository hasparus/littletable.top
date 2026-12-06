import type { TLRecord } from "@tldraw/tlschema";

import type { InstalledGizmo } from "./gizmo-packages";

import { pagePlacement } from "./deck";
import { type ArtifactCommit, artifactState } from "./gizmo-contract";

function isPlaceable(piece: InstalledGizmo | null) {
  return piece?.manifest.kind === "artifact" && piece.manifest.presentation !== "drawer";
}
export function changeArtifact(
  store: {
    get(id: TLRecord["id"]): TLRecord | undefined;
    set(id: TLRecord["id"], record: TLRecord): void;
  },
  command: ArtifactCommit,
  installed: (url: string) => InstalledGizmo | null,
) {
  const piece = store.get(command.piece);
  if (piece?.typeName !== "shape" || piece.type !== "geo") return false;
  const current = piece.meta.gizmo;
  if (
    !artifactState.isValid(current) ||
    current.url !== command.url ||
    current.revision !== command.revision ||
    !isPlaceable(installed(current.url))
  )
    return false;
  const placement = pagePlacement(store, piece, command.page);
  if (!placement || placement.isLocked) return false;
  store.set(piece.id, {
    ...piece,
    meta: {
      ...piece.meta,
      gizmo: { ...current, revision: current.revision + 1, value: command.value },
    },
  });
  return true;
}
