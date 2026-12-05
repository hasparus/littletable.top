import type { Editor } from "tldraw";

import { useCallback, useMemo } from "react";
import { atom, useEditor, useValue } from "tldraw";

import type { ChatMessage } from "../../src/chat";
import type { PingSpot } from "../../src/ping";
import type { PassKeeper } from "./bootstrap";

import { colorFor } from "./colors";
import { type Copy, fill } from "./copy";
import { placeAt, placesOn } from "./places";
import { useBoardUi } from "./ui";

const SHOWN_MS = 6000;
const EDGE = { bottom: 88, left: 28, right: 28, top: 72 };

type LivePing = PingSpot & { id: number; name: string; sub: string };

type PingRefusal = "failed" | "too-fast";

/** Keeps the pings that arrived in the last few seconds, and sends this person's. */
export function usePings(keeper: PassKeeper) {
  const live = useMemo(() => atom<LivePing[]>("live pings", []), []);
  const refusal = useMemo(() => atom<PingRefusal | null>("ping refusal", null), []);

  const arrive = useCallback(
    ({ id, name, ping, sub }: ChatMessage) => {
      if (ping === undefined || live.get().some((shown) => shown.id === id)) return;
      live.update((shown) => [...shown, { ...ping, id, name, sub }]);
      setTimeout(() => live.update((shown) => shown.filter((other) => other.id !== id)), SHOWN_MS);
    },
    [live],
  );

  const send = useCallback(
    async (spot: PingSpot) => {
      let problem: PingRefusal | null = null;
      try {
        const response = await fetch(`${keeper.room}/ping`, {
          body: JSON.stringify(spot),
          headers: {
            Authorization: `Bearer ${await keeper.pass()}`,
            "Content-Type": "application/json",
          },
          method: "POST",
        });
        if (response.status === 429) problem = "too-fast";
        else if (!response.ok) problem = "failed";
      } catch {
        problem = "failed";
      }
      refusal.set(problem);
      if (problem === null) return;
      setTimeout(() => refusal.update((now) => (now === problem ? null : now)), SHOWN_MS);
    },
    [keeper, refusal],
  );

  return { arrive, live, refusal, send };
}

export type Pings = ReturnType<typeof usePings>;

/** The spot under the pointer, read when a context menu opens there. */
export function spotUnderPointer(editor: Editor) {
  const { x, y } = editor.inputs.getCurrentPagePoint();
  const page = editor.getCurrentPageId();
  const place = placeAt(editor, page, { x, y });
  const spot: PingSpot = place === undefined ? { page, x, y } : { page, place, x, y };
  return spot;
}

/** Names a ping's spot by its place and page, as they are called now. */
export function spotName(copy: Copy, editor: Editor | null, { page, place }: PingSpot) {
  const pageName = editor?.getPage(page)?.name;
  if (editor === null || pageName === undefined) return copy.pingPageGone;
  const placeName = placesOn(editor).find(({ id }) => id === place)?.name;
  return placeName === undefined
    ? pageName
    : fill(copy.pingSpot, { page: pageName, place: placeName });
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

function towardEdge(editor: Editor, ping: LivePing) {
  const { h, w } = editor.getViewportScreenBounds();
  const { x, y } = editor.pageToViewport(ping);
  if (x >= 0 && x <= w && y >= 0 && y <= h) return { angle: 0, edge: false, x, y };
  const centre = { x: (EDGE.left + w - EDGE.right) / 2, y: (EDGE.top + h - EDGE.bottom) / 2 };
  const dx = x - centre.x;
  const dy = y - centre.y;
  const across = dx > 0 ? w - EDGE.right - centre.x : centre.x - EDGE.left;
  const down = dy > 0 ? h - EDGE.bottom - centre.y : centre.y - EDGE.top;
  const reach = Math.min(
    dx === 0 ? Infinity : across / Math.abs(dx),
    dy === 0 ? Infinity : down / Math.abs(dy),
  );
  return {
    angle: Math.atan2(dy, dx),
    edge: true,
    x: centre.x + dx * reach,
    y: centre.y + dy * reach,
  };
}

/**
 * Draws live pings for this person: a pulse where it is on screen, an arrow
 * at the edge when it is off screen, and a notice when it is on another page.
 */
export function PingLayer() {
  const editor = useEditor();
  const { copy, open, pings, person } = useBoardUi();
  const shown = useValue(
    "pings on screen",
    () => {
      const current = editor.getCurrentPageId();
      return (pings?.live.get() ?? []).map((ping) => ({
        ping,
        spot: ping.page === current ? towardEdge(editor, ping) : null,
      }));
    },
    [editor, pings],
  );
  const refusal = useValue("ping refusal", () => pings?.refusal.get() ?? null, [pings]);
  const go = (ping: LivePing) => {
    open(null);
    goToSpot(editor, ping);
  };
  const elsewhere = shown.filter(({ ping, spot }) => spot === null && ping.sub !== person.id);

  return (
    <>
      {shown.map(({ ping, spot }) => {
        if (spot === null) return null;
        const color = colorFor(ping.sub);
        const said = fill(copy.pingedBy, { name: ping.name, spot: spotName(copy, editor, ping) });
        return spot.edge ? (
          <button
            aria-label={fill(copy.pingGoToFrom, { name: ping.name })}
            className="pointer-events-auto absolute grid size-11 -translate-1/2 place-items-center rounded-full bg-current shadow-lg focus-visible:outline-2 focus-visible:outline-border-focus"
            key={ping.id}
            onClick={() => go(ping)}
            style={{ color, left: spot.x, top: spot.y }}
            title={said}
            type="button"
          >
            <svg
              aria-hidden="true"
              className="size-5 text-white"
              style={{ rotate: `${spot.angle}rad` }}
              viewBox="0 0 20 20"
            >
              <path
                d="M4 10h11m-4-4 4 4-4 4"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2.5}
              />
            </svg>
          </button>
        ) : (
          <div
            aria-label={fill(copy.pingedHere, { name: ping.name })}
            className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-white bg-current shadow-sm"
            key={ping.id}
            role="img"
            style={{ color, left: spot.x, top: spot.y }}
            title={said}
          >
            <span className="absolute -inset-4 rounded-full border-4 border-current motion-safe:animate-ping" />
            <span className="absolute top-full left-1/2 mt-1.5 max-w-40 -translate-x-1/2 truncate rounded-full bg-current px-2 py-0.5 text-xs font-medium whitespace-nowrap">
              <span className="text-white" dir="auto">
                {ping.name}
              </span>
            </span>
          </div>
        );
      })}
      {(elsewhere.length > 0 || refusal !== null) && (
        <div className="pointer-events-auto absolute top-16 left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col items-center gap-2">
          {elsewhere.map(({ ping }) => (
            <div
              className="flex max-w-full items-center gap-3 rounded-xl bg-bg-secondary py-1.5 ps-3 pe-1.5 text-sm shadow-toast"
              key={ping.id}
              role="status"
            >
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-full"
                style={{ background: colorFor(ping.sub) }}
              />
              <span className="min-w-0 truncate" dir="auto">
                {fill(copy.pingedBy, { name: ping.name, spot: spotName(copy, editor, ping) })}
              </span>
              <button
                className="btn btn-secondary min-h-9 shrink-0 px-3"
                onClick={() => go(ping)}
                type="button"
              >
                {copy.pingGoTo}
              </button>
            </div>
          ))}
          {refusal !== null && (
            <p className="rounded-xl bg-bg-secondary px-3 py-2 text-sm shadow-toast" role="status">
              {refusal === "too-fast" ? copy.pingTooFast : copy.pingFailed}
            </p>
          )}
        </div>
      )}
    </>
  );
}
