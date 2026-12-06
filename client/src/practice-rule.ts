/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw names its record and editor APIs Shape. */
import type { Editor, TLGeoShape } from "tldraw";

import type { GizmoAction } from "./gizmo-library";

import { type InstalledGizmo, roundNumber } from "../../src/gizmo-packages";
import { readPiece } from "./gizmo-geo";

function evaluateRound(source: string, round: number) {
  return new Promise<number>((resolve, reject) => {
    const worker = new Worker(
      new URL("../research/gizmos/psychoscript-demo/rule-worker.js", import.meta.url),
      {
        type: "module",
      },
    );
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const fail = () => {
      finish();
      reject(new Error("Practice rule failed"));
    };
    const timer = setTimeout(fail, 3000);
    worker.addEventListener("error", fail);
    worker.addEventListener("message", ({ data }) => {
      if (!data?.ok || !roundNumber.isValid(data.round)) {
        fail();
        return;
      }
      finish();
      resolve(data.round);
    });
    worker.postMessage({ source, round });
  });
}

export async function runPracticeRule(
  editor: Editor | null,
  pieces: InstalledGizmo[],
  action: GizmoAction,
) {
  const button = editor?.getShape<TLGeoShape>(action.button);
  if (!editor || !button || editor.getCurrentPageId() !== action.page)
    throw new Error("Unknown piece");
  const state = readPiece(button);
  const manifest = pieces.find((piece) => piece.url === state?.url)?.manifest;
  if (state?.kind !== "button" || manifest?.kind !== "button" || !manifest.rule)
    throw new Error("No installed rule");
  const round = await evaluateRound(
    manifest.rule.source,
    state.round ?? manifest.rule.initialRound,
  );
  const latest = editor.getShape<TLGeoShape>(button.id);
  const current = latest && readPiece(latest);
  if (
    !latest ||
    current?.kind !== "button" ||
    current.url !== state.url ||
    current.hits !== state.hits
  )
    throw new Error("Piece changed");
  editor.markHistoryStoppingPoint();
  editor.updateShape<TLGeoShape>({
    id: latest.id,
    type: "geo",
    meta: { ...latest.meta, gizmo: { ...current, round, hits: current.hits + 1 } },
  });
}
