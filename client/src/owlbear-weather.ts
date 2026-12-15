import { useMemo } from "react";
import { createShapeId, type Editor, type TLPageId } from "tldraw";

import type { SdkState, Installation, SdkRequest } from "../../src/owlbear-installation";

import { sceneItems } from "./owlbear-items";

export const weatherManifest = "https://weather.owlbear.rodeo/manifest.json";
const weatherKey = "rodeo.owlbear.weather/weather";

// WARNING: This MAP exists only in the Weather SDK view. Never add it to the editor.
function weatherPage(page: TLPageId, config: SdkState[string][string] | undefined) {
  return {
    id: createShapeId("weather-" + page),
    type: "IMAGE",
    layer: "MAP",
    name: "Entire page",
    text: { plainText: "" },
    visible: true,
    position: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    metadata: config === undefined ? {} : { [weatherKey]: config },
  };
}

export function useWeatherPage(
  entry: Installation,
  page: TLPageId,
  scene: SdkState[string],
  send: (request: SdkRequest) => Promise<object>,
) {
  const config = scene[weatherKey];
  const item = useMemo(
    () => (entry.source === weatherManifest ? weatherPage(page, config) : undefined),
    [entry.source, page, config],
  );
  if (!item) return;
  return {
    item,
    update(metadata: SdkState[string]) {
      const present = weatherKey in metadata;
      return send({
        kind: "metadata",
        id: entry.id,
        scope: "scene",
        page,
        update: present ? { [weatherKey]: metadata[weatherKey] } : {},
        remove: present ? [] : [weatherKey],
      });
    },
  };
}

export function weatherScene(
  editor: Editor,
  entry: Installation,
  owner: boolean,
  page: ReturnType<typeof weatherPage>,
  pageSelected: boolean,
) {
  const pieces =
    entry.access.scene && entry.access.edit
      ? sceneItems(editor, entry, owner)
      : { items: [], selected: [] };
  const target = pageSelected
    ? page
    : pieces.selected.length === 1
      ? pieces.selected[0]
      : undefined;
  return {
    items: [...pieces.items, page],
    selected: owner && !editor.getIsReadonly() && target?.layer === "MAP" ? [target] : [],
  };
}
