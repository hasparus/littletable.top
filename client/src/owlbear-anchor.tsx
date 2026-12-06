/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw provides the TLGeoShape record type. */
import { useContext } from "react";
import { HTMLContainer, type TLGeoShape } from "tldraw";

import { TrackerAnchorContext } from "./owlbear-placement";

export function TrackerWindow({ piece }: { piece: TLGeoShape }) {
  const anchor = useContext(TrackerAnchorContext);
  return (
    <HTMLContainer data-owlbear-window="" style={{ width: piece.props.w, height: piece.props.h }}>
      <div data-owlbear-content="" ref={anchor} />
    </HTMLContainer>
  );
}
