import { useState } from "react";
import { type Editor, useValue } from "tldraw";

import type { Installation } from "../../src/owlbear-installation";
import type { PassKeeper } from "./bootstrap";

import { extensionState } from "./owlbear-extension";
import { isScenePiece } from "./owlbear-items";
import { placeName } from "./places";
import { useBoardUi } from "./ui";

const copy = {
  en: {
    page: "Entire page",
    target: "Weather target",
    selected: "Selected map",
    empty: "Add an image or draw a shape on this page to use it as a map.",
    grant: "Allow map access",
    explain:
      "To apply weather to a map, allow Weather to read all visible pieces and create or edit pieces.",
    select: "Select a piece",
    map: "Map",
    locked: "Locked",
    image: "Image",
    shape: "Shape",
    assign: "Use as map",
    remove: "Stop using as map",
  },
  pl: {
    page: "Cała strona",
    target: "Obszar pogody",
    selected: "Wybrana mapa",
    empty: "Dodaj obraz lub narysuj kształt na tej stronie, aby użyć go jako mapy.",
    grant: "Zezwól na dostęp",
    explain:
      "Aby dodać pogodę na mapie, zezwól rozszerzeniu Weather na odczyt wszystkich widocznych elementów oraz tworzenie i edycję elementów.",
    select: "Wybierz element",
    map: "Mapa",
    locked: "Zablokowany",
    image: "Obraz",
    shape: "Kształt",
    assign: "Ustaw jako mapę",
    remove: "Przestań używać jako mapy",
  },
};

export function WeatherTarget({
  editor,
  state,
  keeper,
  changed,
  pageSelected,
  setPageSelected,
}: {
  editor: Editor;
  state: Installation;
  keeper: PassKeeper;
  changed: (next: Installation[]) => void;
  pageSelected: boolean;
  setPageSelected: (next: boolean) => void;
}) {
  const { locale, copy: boardCopy } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const [grant, setGrant] = useState<"idle" | "busy" | "failed">("idle");
  async function enableMaps() {
    setGrant("busy");
    try {
      const next = await extensionState(keeper, {
        kind: "enableMaps",
        source: state.source,
        id: state.id,
      });
      changed(next);
      setGrant("idle");
    } catch {
      setGrant("failed");
    }
  }
  return (
    <>
      <div role="group" aria-label={labels.target} data-weather-target>
        <button type="button" aria-pressed={pageSelected} onClick={() => setPageSelected(true)}>
          {labels.page}
        </button>
        <button type="button" aria-pressed={!pageSelected} onClick={() => setPageSelected(false)}>
          {labels.selected}
        </button>
      </div>
      {!pageSelected &&
        (state.access.scene && state.access.edit ? (
          <MapControls editor={editor} empty={labels.empty} />
        ) : (
          <div data-weather-grant>
            <p>{labels.explain}</p>
            <button
              type="button"
              data-gizmo-market-action
              disabled={grant === "busy"}
              onClick={() => void enableMaps()}
            >
              {labels.grant}
            </button>
            {grant === "failed" && <p role="alert">{boardCopy.extensionError}</p>}
          </div>
        ))}
    </>
  );
}

export function MapControls({ editor, empty }: { editor: Editor; empty?: string }) {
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
  if (readonly) return null;
  if (pieces.length === 0) return empty ? <p>{empty}</p> : null;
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
