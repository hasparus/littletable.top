/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw's editor uses Shape for its drawing records. */
import { type Editor, HTMLContainer, type TLGeoShape, useValue } from "tldraw";

import type { ArtifactSnapshot } from "../../src/gizmo-packages";

import { artifactState, type ArtifactState } from "../../src/gizmo-contract";
import { ArtifactFrame } from "./artifact-frame";
import { useArtifactCommit } from "./gizmo-installed";
import { useGizmoUi } from "./gizmo-ui";

export function ArtifactPiece({
  editor,
  piece,
  state,
  html,
}: {
  editor: Editor;
  piece: TLGeoShape;
  state: ArtifactState;
  html: string;
}) {
  const commit = useArtifactCommit();
  const { locale } = useGizmoUi();
  const readonly = useValue(
    "artifact access",
    () => editor.getIsReadonly() || editor.isShapeOrAncestorLocked(piece),
    [editor, piece],
  );
  async function save({ revision, value }: ArtifactSnapshot) {
    const latest = editor.getShape<TLGeoShape>(piece.id);
    const current = latest?.meta.gizmo;
    if (
      !latest ||
      !artifactState.isValid(current) ||
      current.url !== state.url ||
      editor.getIsReadonly() ||
      editor.isShapeOrAncestorLocked(latest)
    )
      return false;
    if (commit)
      return commit({
        piece: latest.id,
        page: editor.getCurrentPageId(),
        url: state.url,
        revision,
        value,
      });
    if (current.revision !== revision) return false;
    editor.markHistoryStoppingPoint();
    editor.updateShape<TLGeoShape>({
      id: latest.id,
      type: "geo",
      meta: { ...latest.meta, gizmo: { ...current, revision: revision + 1, value } },
    });
    return true;
  }
  return (
    <HTMLContainer style={{ width: piece.props.w, height: piece.props.h }} data-artifact-piece="">
      <ArtifactFrame
        title={state.name[locale === "pl" ? "pl" : "en"]}
        readonly={readonly}
        html={html}
        state={state}
        save={save}
      />
    </HTMLContainer>
  );
}
