import type { Atom, Editor, TLShapeId } from "tldraw";

import { createContext, type Dispatch, type SetStateAction, useContext } from "react";

import type { BoardFiles } from "./assets";
import type { Person } from "./bootstrap";
import type { Copy } from "./copy";
import type { Flash } from "./highlight";
import type { Pings } from "./pings";
import type { Rolls } from "./rolls";

/** The search sheet is also where the board's places are listed. */
export type Panel = "chat" | "dice" | "people" | "search" | "gizmos";

/**
 * What the board's own controls share: the buttons sit inside tldraw's
 * toolbar and the sheets beside the canvas, so both read it from here.
 */
export type BoardUi = {
  board: string;
  canPlaceGizmos: boolean;
  close: (panel: Panel) => void;
  color: string;
  copy: Copy;
  editor: Editor | null;
  files: BoardFiles;
  /** Where the board's menu leads out: their boards, or the board's home for a guest. */
  exit: { href: string; label: string };
  /** What a chosen search result flashes, on this screen only. */
  highlight: Atom<Flash | null>;
  locale: string;
  naming: TLShapeId | null;
  /**
   * `typing`: the person asked from the keyboard, so the search field
   * takes focus even on a touch screen.
   */
  open: (panel: Panel | null, options?: { typing: boolean }) => void;
  panel: Panel | null;
  person: Person;
  /** Only on the canvas in front, and not on the secret layer, which has no chat. */
  pings?: Pings;
  rollDraft: string;
  rolls: Rolls;
  setNaming: (id: TLShapeId | null) => void;
  setRollDraft: Dispatch<SetStateAction<string>>;
  /** Pins a drawing on everyone else's screen; owners and managers only. */
  showToEveryone?: (id: string) => Promise<boolean>;
  summon?: (target: string) => Promise<boolean>;
  typing: boolean;
};

/** Paint the shared page color below both editors, even when their order changes. */
export const BackgroundSlot = createContext<HTMLElement | null>(null);

export const BoardUiContext = createContext<BoardUi | null>(null);

export function useBoardUi(): BoardUi {
  const ui = useContext(BoardUiContext);
  if (ui === null) throw new Error("board: controls rendered outside the board");
  return ui;
}

export const PANEL_ID: Record<Panel, string> = {
  chat: "board-chat",
  dice: "board-dice",
  people: "board-people",
  search: "board-search",
  gizmos: "board-gizmos",
};
