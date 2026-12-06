import { T } from "@tldraw/validate";
import { atom, type Atom } from "tldraw";

import type { PassKeeper } from "./bootstrap";

const rect = { h: T.number, w: T.number, x: T.number, y: T.number };
const storedPins = T.arrayOf(T.object({ id: T.string, ...rect }));

/** A drawing pinned to this person's screen, and where its window sits there. */
export type Pin = T.TypeOf<typeof storedPins>[number];
export type PinRect = Omit<Pin, "id">;

const SIZE = { h: 440, w: 360 };
const MARGIN = 16;
const lists = new Map<string, Atom<Pin[]>>();

const keyOf = (board: string) => `board:${board}:pins`;

function read(board: string) {
  try {
    return storedPins.validate(JSON.parse(localStorage.getItem(keyOf(board)) ?? "[]"));
  } catch {
    return [];
  }
}

/** The pins this browser keeps for one board layer, read once from its storage. */
export function pinsOf(board: string) {
  let list = lists.get(board);
  if (list === undefined) {
    list = atom(`pins on ${board}`, read(board));
    lists.set(board, list);
  }
  return list;
}

function change(board: string, next: (pins: Pin[]) => Pin[]) {
  const list = pinsOf(board);
  list.update(next);
  try {
    localStorage.setItem(keyOf(board), JSON.stringify(list.get()));
  } catch {
    // WARNING: A browser can block localStorage. Pins then last for the visit.
  }
}

function freeRect(count: number) {
  const w = Math.min(SIZE.w, innerWidth - 2 * MARGIN);
  const h = Math.min(SIZE.h, innerHeight - 160);
  const step = 28 * (count % 6);
  return { h, w, x: Math.max(MARGIN, innerWidth - w - MARGIN - step), y: 72 + step };
}

/** Pins a drawing to this person's screen, or brings its window to the front. */
export function pin(board: string, id: string) {
  change(board, (pins) => {
    const kept = pins.find((other) => other.id === id);
    const rest = pins.filter((other) => other.id !== id);
    return [...rest, kept ?? { id, ...freeRect(pins.length) }];
  });
}

export function unpin(board: string, id: string) {
  change(board, (pins) => pins.filter((other) => other.id !== id));
}

export function placePin(board: string, id: string, place: PinRect) {
  change(board, (pins) => pins.map((other) => (other.id === id ? { id, ...place } : other)));
}

/** Asks the room to pin a drawing on everyone else's screen; only owners and managers may. */
export async function pinForEveryone(keeper: PassKeeper, id: string) {
  try {
    const response = await fetch(`${keeper.room}/pin`, {
      body: JSON.stringify({ id }),
      headers: {
        Authorization: `Bearer ${await keeper.pass()}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    return response.ok;
  } catch {
    return false;
  }
}
