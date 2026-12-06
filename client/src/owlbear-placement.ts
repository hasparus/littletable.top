/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw API names refer to its shape records. */
import { createContext } from "react";
import { createShapeId, type Editor, type TLGeoShape, toRichText } from "tldraw";

const trackerId = createShapeId("owlbear-initiative-window");
export const TrackerAnchorContext = createContext<((node: HTMLDivElement | null) => void) | null>(
  null,
);

export function isTrackerWindow(piece: TLGeoShape) {
  return piece.id === trackerId && piece.meta.owlbearInitiativePanel === true;
}
export function placeTrackerWindow(editor: Editor, title: string) {
  if (editor.getIsReadonly()) return;
  const existing = editor.getShape(trackerId);
  if (existing) {
    const page = editor.getAncestorPageId(existing);
    if (page && page !== editor.getCurrentPageId()) editor.setCurrentPage(page);
    editor.select(trackerId);
    editor.zoomToSelection();
    return;
  }
  const viewport = editor.getViewportPageBounds();
  const selected = editor.getSelectionPageBounds();
  const width = 350;
  const height = 280;
  const gap = 16 / editor.getZoomLevel();
  const left =
    selected && selected.maxX + gap + width <= viewport.maxX
      ? selected.maxX + gap
      : selected && selected.minX - gap - width >= viewport.minX
        ? selected.minX - gap - width
        : viewport.center.x - width / 2;
  const top = viewport.center.y - height / 2;
  editor.markHistoryStoppingPoint();
  editor.createShape<TLGeoShape>({
    type: "geo",
    id: trackerId,
    x: left,
    y: top,
    props: { w: width, h: height, geo: "rectangle", richText: toRichText(title) },
    meta: { owlbearInitiativePanel: true },
  });
}
export function removeTrackerWindow(editor: Editor) {
  const piece = editor.getShape<TLGeoShape>(trackerId);
  if (piece && isTrackerWindow(piece)) editor.deleteShape(trackerId);
}
