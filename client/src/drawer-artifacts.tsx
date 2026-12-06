import { type Ref, useState } from "react";

import type { DrawerCommit } from "../../src/gizmo-contract";
import type { InstalledGizmo } from "../../src/gizmo-packages";

import { ArtifactFrame } from "./artifact-frame";
import { useGizmoUi } from "./gizmo-ui";

export function DrawerArtifact({
  piece,
  online,
  save,
  arrival,
}: {
  piece: InstalledGizmo;
  online: boolean;
  save?: (update: DrawerCommit) => Promise<boolean>;
  arrival?: Ref<HTMLButtonElement>;
}) {
  const { locale } = useGizmoUi();
  const [open, setOpen] = useState(false);
  const { manifest } = piece;
  if (manifest.kind !== "artifact" || manifest.presentation !== "drawer") return null;
  const name = manifest.name[locale === "pl" ? "pl" : "en"];
  return (
    <div data-drawer-artifact="">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} ref={arrival}>
        {name}
      </button>
      {open && (
        <div style={{ aspectRatio: manifest.width + "/" + manifest.height }}>
          <ArtifactFrame
            html={manifest.html}
            title={name}
            state={piece.drawer ?? { revision: 0, value: manifest.initial }}
            readonly={!online || !save}
            save={(change) => save?.({ ...change, url: piece.url }) ?? Promise.resolve(false)}
          />
        </div>
      )}
    </div>
  );
}
