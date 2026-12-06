import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";

import type { ArtifactCommit } from "../../src/gizmo-contract";
import type { InstalledGizmo } from "../../src/gizmo-packages";
import type { boardLookup } from "./board-gizmo-lookup";
import type { GizmoAction } from "./gizmo-library";

type Lookup = {
  save?: (commit: ArtifactCommit) => Promise<boolean>;
  act?: (action: GizmoAction) => Promise<void>;
  get(url: string): InstalledGizmo | undefined;
  load(url: string): void;
  subscribe(fn: () => void): () => void;
};
const noop: () => void = () => false;
const missing = new Map<string, InstalledGizmo>();
const empty: Lookup = { get: (url) => missing.get(url), load: noop, subscribe: () => noop };
const Context = createContext(empty);

export function BoardInstallations({
  lookup,
  revision,
  online,
  children,
}: {
  lookup: ReturnType<typeof boardLookup>;
  revision: number;
  online: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    if (online) lookup.refresh();
    else lookup.clear();
  }, [lookup, online, revision]);
  return <Context.Provider value={online ? lookup : empty}>{children}</Context.Provider>;
}

export function PracticeInstallations({
  pieces,
  act,
  children,
}: {
  pieces: InstalledGizmo[];
  act?: Lookup["act"];
  children: ReactNode;
}) {
  const lookup = useMemo(
    () => ({ ...empty, act, get: (url: string) => pieces.find((piece) => piece.url === url) }),
    [act, pieces],
  );
  return <Context.Provider value={lookup}>{children}</Context.Provider>;
}

export function useInstalledGizmo(url: string) {
  const lookup = useContext(Context);
  const piece = useSyncExternalStore(lookup.subscribe, () => lookup.get(url));
  useEffect(() => {
    if (piece) return;
    const refresh = () => lookup.load(url);
    refresh();
    globalThis.addEventListener("online", refresh);
    return () => globalThis.removeEventListener("online", refresh);
  }, [lookup, piece, url]);
  return piece;
}

export function useGizmoAction() {
  return useContext(Context).act;
}

export function useArtifactCommit() {
  return useContext(Context).save;
}
