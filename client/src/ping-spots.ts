import type { Editor } from "tldraw";

import type { PingSpot } from "../../src/ping";

import { type Copy, fill } from "./copy";
import { placeAt } from "./places";

const EDGE = { bottom: 88, left: 28, right: 28, top: 72 };

/** The spot under the pointer, read when a context menu opens there. */
export function spotUnderPointer(editor: Editor) {
  const { x, y } = editor.inputs.getCurrentPagePoint();
  const spot: PingSpot = { page: editor.getCurrentPageId(), x, y };
  return spot;
}

/** Names a ping's spot by the place that holds it and its page, as they are now. */
export function spotName(copy: Copy, editor: Editor, ping: PingSpot) {
  const pageName = editor.getPage(ping.page)?.name;
  if (pageName === undefined) return copy.pingPageGone;
  const place = placeAt(editor, ping.page, ping);
  return place === undefined
    ? pageName
    : fill(copy.pingSpot, { page: pageName, place: place.name });
}

/** Brings the spot to the middle of the screen, on its page. */
export function goToSpot(editor: Editor, { page, x, y }: PingSpot) {
  if (editor.getPage(page) === undefined) return;
  if (editor.getInstanceState().followingUserId !== null) editor.stopFollowingUser();
  const away = page !== editor.getCurrentPageId();
  if (away) {
    editor.markHistoryStoppingPoint("change-page");
    editor.setCurrentPage(page);
  }
  // WARNING: On a page switch, an animated move would start at that page's old camera position.
  const animation = away ? undefined : { duration: editor.options.animationMediumMs };
  editor.centerOnPoint({ x, y }, { animation });
}

/**
 * Where a ping on the current page shows: at its spot when that is inside
 * the clear part of the screen, else on that part's edge, toward the spot.
 */
export function towardEdge(editor: Editor, ping: PingSpot) {
  const { h, w } = editor.getViewportScreenBounds();
  const { x, y } = editor.pageToViewport(ping);
  const right = w - EDGE.right;
  const bottom = h - EDGE.bottom;
  if (x >= EDGE.left && x <= right && y >= EDGE.top && y <= bottom) {
    return { angle: 0, edge: false, x, y };
  }
  const centre = { x: (EDGE.left + right) / 2, y: (EDGE.top + bottom) / 2 };
  const dx = x - centre.x;
  const dy = y - centre.y;
  const reach = Math.min(
    dx === 0 ? Infinity : (right - centre.x) / Math.abs(dx),
    dy === 0 ? Infinity : (bottom - centre.y) / Math.abs(dy),
  );
  return {
    angle: Math.atan2(dy, dx),
    edge: true,
    x: centre.x + dx * reach,
    y: centre.y + dy * reach,
  };
}
