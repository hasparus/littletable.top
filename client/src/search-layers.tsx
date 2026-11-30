import type { Atom } from "@tldraw/state";

import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

import type { PassKeeper } from "./bootstrap";
import type { Jump, OpenLayer, SearchLayer } from "./search-layer";
import type { StoredText } from "./stored-text";

import { SecretList } from "./search-secret";

/** What the board's canvases and its search sheet share about the layers. */
export type SearchLayers = {
  /** The shared board's ID: both layers keep the places list's star under it. */
  board: string;
  /** What search chose to show; the canvas of its layer takes it once that layer is in front. */
  jump: Atom<Jump | null>;
  layers: SearchLayer[];
  /** Takes a canvas's live index while its editor is up, and null when it goes. */
  put: (secret: boolean, layer: OpenLayer | null) => void;
  /** Shows a result or place, bringing its layer to the front and opening it first if needed. */
  reveal: (jump: Jump) => void;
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
  jump,
  keeper,
  secret,
  secretInFront,
}: {
  children: ReactNode;
  /** Brings a layer to the front, opening it if needed. False when the layer cannot come forward. */
  front: (secret: boolean) => boolean;
  jump: Atom<Jump | null>;
  keeper: PassKeeper;
  /** The secret layer's passes and stored text, or null when this person has no secret layer. */
  secret: { keeper: PassKeeper; texts: StoredText } | null;
  secretInFront: boolean;
}) {
  const [open, setOpen] = useState<{ secret: OpenLayer | null; shared: OpenLayer | null }>({
    secret: null,
    shared: null,
  });
  const listed = useMemo(
    () => (secret === null ? null : new SecretList(secret.keeper, secret.texts)),
    [secret],
  );
  const layers = useMemo(
    () => [open.shared, open.secret ?? listed].filter((layer) => layer !== null),
    [listed, open],
  );
  const put = useCallback<SearchLayers["put"]>(
    (ofSecret, layer) =>
      setOpen((current) => ({ ...current, [ofSecret ? "secret" : "shared"]: layer })),
    [],
  );
  const reveal = useCallback<SearchLayers["reveal"]>(
    (next) => {
      if (next.secret === secretInFront || front(next.secret)) jump.set(next);
    },
    [front, jump, secretInFront],
  );
  const value = useMemo(
    () => ({ board: keeper.bootstrap.board, jump, layers, put, reveal }),
    [jump, keeper, layers, put, reveal],
  );
  return <SearchLayersContext.Provider value={value}>{children}</SearchLayersContext.Provider>;
}
