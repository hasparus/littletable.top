/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw's editor uses Shape for its drawing records. */
import { T } from "@tldraw/validate";
import { useEffect, useRef } from "react";
import { type Editor, HTMLContainer, type TLGeoShape, useValue } from "tldraw";

import { artifactState, type ArtifactState } from "../../src/gizmo-contract";
import { artifactValue } from "../../src/gizmo-packages";
import { useArtifactCommit } from "./gizmo-installed";
import { useGizmoUi } from "./gizmo-ui";

const request = T.object({ revision: T.integer, value: artifactValue });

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
  const save = useArtifactCommit();
  const { locale } = useGizmoUi();
  const readonly = useValue(
    "artifact access",
    () => editor.getIsReadonly() || editor.isShapeOrAncestorLocked(piece),
    [editor, piece],
  );
  const channel = useRef<MessagePort | null>(null);
  useEffect(() => {
    channel.current?.postMessage({
      snapshot: { value: state.value, revision: state.revision, readonly },
    });
  }, [state.value, state.revision, readonly]);
  useEffect(
    () => () => {
      channel.current?.close();
    },
    [],
  );

  function connect(frame: HTMLIFrameElement) {
    // WARNING: A document which navigates itself must never receive a fresh capability.
    if (channel.current) {
      channel.current.close();
      return;
    }
    if (!frame.contentWindow) return;
    const { port1, port2 } = new MessageChannel();
    channel.current = port1;
    let pending = false;
    let nextSave = 0;
    port1.onmessage = async ({ data }) => {
      const latest = editor.getShape<TLGeoShape>(piece.id);
      const current = latest?.meta.gizmo;
      if (
        !latest ||
        !artifactState.isValid(current) ||
        current.url !== state.url ||
        editor.getIsReadonly() ||
        editor.isShapeOrAncestorLocked(latest) ||
        !request.isValid(data) ||
        pending ||
        current.revision !== data.revision ||
        performance.now() < nextSave
      ) {
        port1.postMessage({ saved: false });
        return;
      }
      pending = true;
      nextSave = performance.now() + 100;
      try {
        const { value, revision } = data;
        if (save) {
          const ok = await save({
            piece: latest.id,
            page: editor.getCurrentPageId(),
            url: state.url,
            revision,
            value,
          });
          if (!ok) {
            port1.postMessage({ saved: false });
            return;
          }
        } else {
          editor.markHistoryStoppingPoint();
          editor.updateShape<TLGeoShape>({
            id: latest.id,
            type: "geo",
            meta: { ...latest.meta, gizmo: { ...current, revision: revision + 1, value } },
          });
        }
        port1.postMessage({
          saved: true,
          snapshot: { value, revision: revision + 1, readonly: false },
        });
      } catch {
        port1.postMessage({ saved: false });
      } finally {
        pending = false;
      }
    };
    frame.contentWindow.postMessage(
      {
        type: "initialize",
        html,
        snapshot: { value: state.value, revision: state.revision, readonly },
      },
      "*",
      [port2],
    );
  }

  return (
    <HTMLContainer style={{ width: piece.props.w, height: piece.props.h }} data-artifact-piece="">
      <iframe
        loading="lazy"
        src="/gizmo-frame"
        title={state.name[locale === "pl" ? "pl" : "en"]}
        referrerPolicy="no-referrer"
        sandbox="allow-scripts"
        onLoad={(event) => connect(event.currentTarget)}
      />
    </HTMLContainer>
  );
}
