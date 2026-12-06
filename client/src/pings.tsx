import { useCallback, useMemo, useRef } from "react";
import { atom, useEditor, useValue } from "tldraw";

import type { PassKeeper } from "./bootstrap";

import { type PingLine as Line, pingLine, type PingSpot } from "../../src/ping";
import { colorFor } from "./colors";
import { fill } from "./copy";
import { goToSpot, spotName, towardEdge } from "./ping-spots";
import { useBoardUi } from "./ui";

const SHOWN_MS = 6000;

type Refusal = { reason: "failed" | "too-fast"; serial: number };

/** Keeps the pings that arrived in the last few seconds, and sends this person's. */
export function usePings(keeper: PassKeeper) {
  const live = useMemo(() => atom<Line[]>("live pings", []), []);
  const refusal = useMemo(() => atom<Refusal | null>("ping refusal", null), []);
  const serial = useRef(0);

  const receive = useCallback(
    (line: Line) => {
      if (live.get().some((shown) => shown.id === line.id)) return;
      live.update((shown) => [...shown, line]);
      setTimeout(() => live.update((shown) => shown.filter(({ id }) => id !== line.id)), SHOWN_MS);
    },
    [live],
  );

  const send = useCallback(
    async (spot: PingSpot) => {
      serial.current += 1;
      const mine = serial.current;
      let reason: Refusal["reason"] | null = null;
      try {
        const response = await fetch(`${keeper.room}/ping`, {
          body: JSON.stringify(spot),
          headers: {
            Authorization: `Bearer ${await keeper.pass()}`,
            "Content-Type": "application/json",
          },
          method: "POST",
        });
        if (response.ok) {
          const sent: unknown = await response.json();
          if (pingLine.isValid(sent)) receive(sent);
        } else reason = response.status === 429 ? "too-fast" : "failed";
      } catch {
        reason = "failed";
      }
      refusal.set(reason === null ? null : { reason, serial: mine });
      if (reason === null) return;
      setTimeout(() => refusal.update((now) => (now?.serial === mine ? null : now)), SHOWN_MS);
    },
    [keeper, receive, refusal],
  );

  return useMemo(() => ({ live, receive, refusal, send }), [live, receive, refusal, send]);
}

export type Pings = ReturnType<typeof usePings>;

/** A ping's chat line: where it was, and a way there. */
export function PingLine({ ping }: { ping: PingSpot }) {
  const { copy, editor, open } = useBoardUi();
  const spot = useValue(
    "ping line spot",
    () => (editor === null ? copy.pingPageGone : spotName(copy, editor, ping)),
    [copy, editor, ping],
  );
  const said = fill(copy.pinged, { spot });
  if (editor?.getPage(ping.page) === undefined) return said;
  return (
    <>
      {said}{" "}
      <button
        aria-label={fill(copy.pingGoToSpot, { spot })}
        className="font-semibold underline underline-offset-2"
        onClick={() => {
          open(null);
          goToSpot(editor, ping);
        }}
        type="button"
      >
        {copy.pingGoTo}
      </button>
    </>
  );
}

type Called = { line: Line; said: string; spot: string };

type Go = (ping: PingSpot) => void;

function PingPulse({ line, said, where }: Called & { where: { x: number; y: number } }) {
  const { copy } = useBoardUi();
  return (
    <div
      aria-label={fill(copy.pingedHere, { name: line.name })}
      className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-white bg-current shadow-sm"
      role="img"
      style={{ color: colorFor(line.sub), left: where.x, top: where.y }}
      title={said}
    >
      <span className="absolute -inset-4 rounded-full border-4 border-current motion-safe:animate-ping" />
      <span className="absolute top-full left-1/2 mt-1.5 max-w-40 -translate-x-1/2 truncate rounded-full bg-current px-2 py-0.5 text-xs font-medium whitespace-nowrap">
        <span className="text-white" dir="auto">
          {line.name}
        </span>
      </span>
    </div>
  );
}

function PingArrow({
  go,
  line,
  said,
  where,
}: Called & { go: Go; where: { angle: number; x: number; y: number } }) {
  const { copy } = useBoardUi();
  return (
    <button
      aria-label={fill(copy.pingGoToFrom, { name: line.name })}
      className="pointer-events-auto absolute grid size-11 -translate-1/2 place-items-center rounded-full bg-current shadow-lg focus-visible:outline-2 focus-visible:outline-border-focus"
      onClick={() => go(line.ping)}
      style={{ color: colorFor(line.sub), left: where.x, top: where.y }}
      title={said}
      type="button"
    >
      <svg
        aria-hidden="true"
        className="size-5 text-white"
        style={{ rotate: `${where.angle}rad` }}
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
  );
}

function PingNotice({ go, line, said, spot }: Called & { go: Go }) {
  const { copy } = useBoardUi();
  return (
    <div
      aria-label={said}
      className="flex max-w-full items-center gap-3 rounded-xl bg-bg-secondary py-1.5 ps-3 pe-1.5 text-sm shadow-toast"
      role="group"
    >
      <span
        aria-hidden="true"
        className="size-2.5 shrink-0 rounded-full"
        style={{ background: colorFor(line.sub) }}
      />
      <span aria-hidden="true" className="min-w-0 truncate" dir="auto">
        {said}
      </span>
      <button
        aria-label={fill(copy.pingGoToSpot, { spot })}
        className="btn btn-secondary min-h-9 shrink-0 px-3"
        onClick={() => go(line.ping)}
        type="button"
      >
        {copy.pingGoTo}
      </button>
    </div>
  );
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
      return (pings?.live.get() ?? [])
        .filter(({ ping }) => editor.getPage(ping.page) !== undefined)
        .map((line) => {
          const spot = spotName(copy, editor, line.ping);
          const said = fill(copy.pingedBy, { name: line.name, spot });
          const where = line.ping.page === current ? towardEdge(editor, line.ping) : null;
          return { line, said, spot, where };
        });
    },
    [copy, editor, pings],
  );
  const refusal = useValue("ping refusal", () => pings?.refusal.get() ?? null, [pings]);
  const refused =
    refusal === null ? null : refusal.reason === "too-fast" ? copy.pingTooFast : copy.pingFailed;
  const go = (ping: PingSpot) => {
    open(null);
    goToSpot(editor, ping);
  };
  const others = shown.filter(({ line }) => line.sub !== person.id);
  const latest = others.at(-1);
  const elsewhere = others.filter(({ where }) => where === null);

  return (
    <>
      <p className="sr-only" role="status">
        {latest !== undefined && <span key={latest.line.id}>{latest.said}</span>}
        {refusal !== null && <span key={refusal.serial}> {refused}</span>}
      </p>
      {shown.map(({ line, said, spot, where }) => {
        if (where === null) return null;
        const called = { line, said, spot, where };
        return where.edge ? (
          <PingArrow go={go} key={line.id} {...called} />
        ) : (
          <PingPulse key={line.id} {...called} />
        );
      })}
      {(elsewhere.length > 0 || refused !== null) && (
        <div className="pointer-events-auto absolute top-16 left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col items-center gap-2">
          {elsewhere.map(({ line, said, spot }) => (
            <PingNotice go={go} key={line.id} line={line} said={said} spot={spot} />
          ))}
          {refused !== null && (
            <p
              aria-hidden="true"
              className="rounded-xl bg-bg-secondary px-3 py-2 text-sm shadow-toast"
            >
              {refused}
            </p>
          )}
        </div>
      )}
    </>
  );
}
