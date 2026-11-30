import type { Signal, TLPageId } from "tldraw";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { PassKeeper } from "./bootstrap";
import type { Place } from "./places";
import type { BoardSearch } from "./search-board";
import type { Hit } from "./search-index";

import { SecretList } from "./search-secret";

/** One layer of the board as search reads it: open in this browser, or only listed by its room. */
export type SearchLayer = {
  /** The layer's live index while its editor is open here; showing a result needs it. */
  readonly open: BoardSearch | null;
  /** How many of the layer's images search cannot fully find yet. */
  readonly pending: Signal<number>;
  readonly secret: boolean;
  readonly state: Signal<"failed" | "loading" | "ready">;
  pageName: (page: TLPageId) => string | null;
  places: () => Place[];
  search: (query: string) => Hit[];
  /** Brings the layer up to date and keeps it so until the returned function is called. */
  watch: () => () => void;
};

/** What the board's canvases and its search sheet share about the layers. */
export type SearchLayers = {
  /** The shared board's ID: both layers keep the places list's star under it. */
  board: string;
  layers: SearchLayer[];
  /** Takes a canvas's live index when its editor mounts, and null when it goes. */
  put: (secret: boolean, open: BoardSearch | null) => void;
  /** Brings a layer to the front, opening it first if needed, then hands over its live index. */
  show: (secret: boolean, reveal: (open: BoardSearch) => void) => void;
};

const SearchLayersContext = createContext<SearchLayers | null>(null);

export function useSearchLayers() {
  const layers = useContext(SearchLayersContext);
  if (layers === null) throw new Error("board: search used outside the board");
  return layers;
}

/**
 * Gathers the board's layers for search. A secret layer that is not open
 * is read from its room's list until its canvas brings a live index.
 */
export function SearchLayersProvider({
  children,
  front,
  keeper,
  secretInFront,
  secretKeeper,
}: {
  children: ReactNode;
  /** Brings the shared board or the secret layer to the front, opening the layer if needed. */
  front: (secret: boolean) => void;
  keeper: PassKeeper;
  secretInFront: boolean;
  /** The secret layer's passes, or null when this person has no secret layer. */
  secretKeeper: PassKeeper | null;
}) {
  const [shared, setShared] = useState<BoardSearch | null>(null);
  const [secret, setSecret] = useState<BoardSearch | null>(null);
  const listed = useMemo(
    () => (secretKeeper === null ? null : new SecretList(secretKeeper)),
    [secretKeeper],
  );
  const layers = useMemo(
    () => [shared, secret ?? listed].filter((layer) => layer !== null),
    [listed, secret, shared],
  );
  const awaited = useRef<{ reveal: (open: BoardSearch) => void; secret: boolean } | null>(null);
  useLayoutEffect(() => {
    const jump = awaited.current;
    const open = jump?.secret === true ? secret : shared;
    if (jump === null || open === null || jump.secret !== secretInFront) return;
    awaited.current = null;
    jump.reveal(open);
  }, [secret, secretInFront, shared]);
  const show = useCallback<SearchLayers["show"]>(
    (toSecret, reveal) => {
      const open = toSecret ? secret : shared;
      if (open !== null && toSecret === secretInFront) {
        reveal(open);
        return;
      }
      awaited.current = { reveal, secret: toSecret };
      front(toSecret);
    },
    [front, secret, secretInFront, shared],
  );
  const put = useCallback<SearchLayers["put"]>(
    (ofSecret, open) => (ofSecret ? setSecret : setShared)(open),
    [],
  );
  const value = useMemo(
    () => ({ board: keeper.bootstrap.board, layers, put, show }),
    [keeper, layers, put, show],
  );
  return <SearchLayersContext.Provider value={value}>{children}</SearchLayersContext.Provider>;
}
