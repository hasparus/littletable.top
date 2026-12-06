import type { Box, BoxLike, Editor, IndexKey, TLPageId, TLShape, TLShapeId, VecLike } from "tldraw";

import { useCallback, useState } from "react";
import { computed, WeakCache } from "tldraw";

import { PLACE_KEY, placeNameOf } from "../../src/search-list";

export const MAX_PLACE_NAME = 60;

export type Place = { id: TLShapeId; name: string; page: TLPageId; pageIndex: IndexKey };

export const placeName = (drawing: TLShape): string | null => placeNameOf(drawing.meta);

export function placesOn(editor: Editor): Place[] {
  return editor.getPages().flatMap((page) =>
    [...editor.getPageShapeIds(page)].flatMap((id) => {
      const drawing = editor.getShape(id);
      const name = drawing === undefined ? null : placeName(drawing);
      return name === null ? [] : [{ id, name, page: page.id, pageIndex: page.index }];
    }),
  );
}

/**
 * What a new place is called before anyone types: a frame's own name, else
 * nothing, so the field shows its placeholder.
 */
export function suggestedName(drawing: TLShape): string {
  const props = drawing.props as { name?: unknown };
  return drawing.type === "frame" && typeof props.name === "string" ? props.name : "";
}

function setMeta(editor: Editor, id: TLShapeId, name: string | null): void {
  const drawing = editor.getShape(id);
  if (drawing === undefined) return;
  const { [PLACE_KEY]: _previous, ...meta } = drawing.meta;
  // WARNING: Allow naming locked shapes without unlocking them. Maps often serve as a fixed background.
  editor.run(
    () => {
      editor.updateShape({
        id,
        meta: name === null ? meta : { ...meta, [PLACE_KEY]: name },
        type: drawing.type,
      });
    },
    { ignoreShapeLock: true },
  );
}

export const nameAsPlace = (editor: Editor, id: TLShapeId, name: string) =>
  setMeta(editor, id, name.trim().slice(0, MAX_PLACE_NAME));

export const removePlace = (editor: Editor, id: TLShapeId) => setMeta(editor, id, null);

export function goToBounds(editor: Editor, page: TLPageId, bounds: BoxLike): void {
  const away = page !== editor.getCurrentPageId();
  if (editor.getInstanceState().followingUserId !== null) editor.stopFollowingUser();
  if (away) {
    editor.markHistoryStoppingPoint("change-page");
    editor.setCurrentPage(page);
  }
  editor.zoomToBounds(bounds, {
    // WARNING: On a page switch, an animated zoom would start at that page's old camera position.
    animation: away ? undefined : { duration: editor.options.animationMediumMs },
    inset: 32,

    targetZoom: 1,
  });
}

type PlaceArea = { area: number; bounds: Box; place: Place };

function watchPlaceAreas(editor: Editor) {
  return computed<PlaceArea[]>("place areas", () =>
    placesOn(editor).flatMap((place) => {
      const bounds = editor.getShapePageBounds(place.id);
      return bounds === undefined ? [] : [{ area: bounds.w * bounds.h, bounds, place }];
    }),
  );
}

// WARNING: Every ping line in the chat asks; one shared list keeps a drawing change from walking the board once per line.
const placeAreas = new WeakCache<Editor, ReturnType<typeof watchPlaceAreas>>();

/** The smallest place on `page` that holds `point`, so a ping can say where it lies. */
export function placeAt(editor: Editor, page: TLPageId, point: VecLike) {
  let smallest: PlaceArea | undefined;
  for (const held of placeAreas.get(editor, watchPlaceAreas).get()) {
    if (held.place.page !== page || !held.bounds.containsPoint(point)) continue;
    if (smallest === undefined || held.area < smallest.area) smallest = held;
  }
  return smallest?.place;
}

export function goTo(editor: Editor, id: TLShapeId): void {
  const page = editor.getAncestorPageId(id);
  const bounds = editor.getShapePageBounds(id);
  if (page === undefined || bounds === undefined) return;
  goToBounds(editor, page, bounds);
}

/**
 * The one place each person keeps first in their own list. Private to this
 * browser; storage may be off (private mode), and then the star lasts the visit.
 */
export function useMyPlace(board: string): [TLShapeId | null, (id: TLShapeId | null) => void] {
  const key = `board:${board}:my-place`;
  const [mine, setMine] = useState<TLShapeId | null>(() => {
    try {
      return localStorage.getItem(key) as TLShapeId | null;
    } catch {
      return null;
    }
  });
  const choose = useCallback(
    (id: TLShapeId | null) => {
      setMine(id);
      try {
        if (id === null) localStorage.removeItem(key);
        else localStorage.setItem(key, id);
      } catch {
        // WARNING: A browser can block localStorage. Retain the star in memory if the write fails.
      }
    },
    [key],
  );
  return [mine, choose];
}

const byPage = (a: Place, b: Place) =>
  a.pageIndex < b.pageIndex ? -1 : a.pageIndex > b.pageIndex ? 1 : 0;

/** Puts the starred place first, then sorts by page and name. */
export function ordered<T extends { place: Place }>(
  list: T[],
  mine: TLShapeId | null,
  locale: string,
): T[] {
  return list.toSorted(
    ({ place: a }, { place: b }) =>
      Number(b.id === mine) - Number(a.id === mine) ||
      byPage(a, b) ||
      a.name.localeCompare(b.name, locale),
  );
}
