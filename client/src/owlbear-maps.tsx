import { type Editor, useValue } from "tldraw";

import { isScenePiece } from "./owlbear-items";
import { placeName } from "./places";
import { useBoardUi } from "./ui";

const copy = {
  en: {
    select: "Select a piece",
    map: "Map",
    locked: "Locked",
    image: "Image",
    shape: "Shape",
    assign: "Use as map",
    remove: "Stop using as map",
  },
  pl: {
    select: "Wybierz element",
    map: "Mapa",
    locked: "Zablokowany",
    image: "Obraz",
    shape: "Kształt",
    assign: "Ustaw jako mapę",
    remove: "Przestań używać jako mapy",
  },
};

export function MapControls({ editor }: { editor: Editor }) {
  const { locale } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const pieces = useValue(
    "Owlbear map choices",
    () =>
      editor
        .getCurrentPageShapesSorted()
        .flatMap((shape) => {
          if (!isScenePiece(editor, shape)) return [];
          const { id, type, props } = shape;
          const asset = type === "image" && props.assetId ? editor.getAsset(props.assetId) : null;
          const name =
            placeName(shape) ||
            editor.getShapeUtil(shape).getText(shape)?.trim() ||
            (type === "image"
              ? props.altText || (asset?.type === "image" && asset.props.name) || labels.image
              : labels.shape);
          const map = shape.meta.owlbearMap === true;
          const locked = editor.isShapeOrAncestorLocked(shape);
          const size = Math.round(props.w) + " × " + Math.round(props.h);
          const label = [name.slice(0, 60), size, locked && labels.locked]
            .filter(Boolean)
            .join(" · ");
          return [{ id, type, map, label, area: props.w * props.h }];
        })
        .sort((a, b) => Number(b.map) - Number(a.map) || b.area - a.area),
    [editor, labels],
  );
  const readonly = useValue("Map read-only", () => editor.getIsReadonly(), [editor]);
  const selected = useValue("Selected map", () => editor.getOnlySelectedShapeId(), [editor]);
  const current = pieces.find((piece) => piece.id === selected);
  if (pieces.length === 0 || readonly) return null;
  return (
    <div data-extension-map>
      <select
        aria-label={labels.select}
        value={current?.id ?? ""}
        onChange={(event) => {
          const piece = pieces.find(({ id }) => id === event.target.value);
          if (piece) editor.select(piece.id);
        }}
      >
        <option value="" disabled>
          {labels.select}
        </option>
        {pieces.map(({ id, label, map }) => (
          <option key={id} value={id}>
            {map && current?.id !== id ? labels.map + " · " + label : label}
          </option>
        ))}
      </select>
      {current && (
        <button
          type="button"
          data-gizmo-market-action
          aria-pressed={current.map}
          aria-label={current.map ? labels.remove : labels.assign}
          title={current.map ? labels.remove : labels.assign}
          onClick={() => {
            const { id, type, map } = current;
            editor.markHistoryStoppingPoint("owlbear-map");
            editor.run(() => editor.updateShape({ id, type, meta: { owlbearMap: !map } }), {
              ignoreShapeLock: true,
            });
          }}
        >
          {current.map && (
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
              <path
                d="M3 8l3 3 7-7"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>
          )}
          {current.map ? labels.map : labels.assign}
        </button>
      )}
    </div>
  );
}
