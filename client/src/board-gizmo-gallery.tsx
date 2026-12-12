import type { Editor } from "tldraw";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { DrawerCommit } from "../../src/gizmo-contract";
import type { GizmoDecision, GizmoRequest, InstalledGizmo } from "../../src/gizmo-packages";
import type { Installation, Extension } from "../../src/owlbear-installation";
import type { PassKeeper } from "./bootstrap";
import type { DeckActions } from "./deck";

import { GizmoDrawer } from "./gizmo-drawer";
import {
  changeGizmoRequest,
  installGizmo,
  removeGizmo,
  roomGizmoRequests,
  roomGizmos,
} from "./gizmo-library";
import { registry } from "./gizmo-registry";
import { GizmoRequestDialog } from "./gizmo-request-dialog";
import { OwlbearBoard } from "./owlbear-board";
import { extensionState } from "./owlbear-extension";
import { useBoardUi } from "./ui";

function useGizmoInventory(
  keeper: PassKeeper,
  online: boolean,
  owner: boolean,
  shown: boolean,
  revision: number,
  drawerRevision: number,
) {
  const [extensions, setExtensions] = useState<Installation[] | null>(null);
  const [pieces, setPieces] = useState<InstalledGizmo[] | null>(null);
  const [entries, setEntries] = useState<GizmoRequest[]>([]);
  const [inventoryFailed, setInventoryFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [arrival, setArrival] = useState<string>();
  const [localRevision, setLocalRevision] = useState(0);
  const known = useRef<GizmoRequest[]>([]);
  const [wasShown, setWasShown] = useState(shown);
  if (wasShown !== shown) {
    setWasShown(shown);
    if (!shown) setArrival(undefined);
  }
  const loadFailed = useEffectEvent(() => setFailed(true));
  const receive = useEffectEvent((requests: GizmoRequest[]) => {
    if (shown && !owner) {
      const pendingIds = new Set(
        known.current.filter((entry) => entry.status === "pending").map((entry) => entry.id),
      );
      const approved = requests.find((entry) => entry.installedUrl && pendingIds.has(entry.id));
      if (approved) setArrival(approved.installedUrl);
    }
    known.current = requests;

    setEntries(requests);
    setFailed(false);
  });

  useEffect(() => {
    if (!online || !shown) return;
    const controller = new AbortController();
    void roomGizmos(keeper, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) {
          setPieces(items);
          setInventoryFailed(false);
        }
      },
      () => {
        if (!controller.signal.aborted) setInventoryFailed(true);
      },
    );
    return () => controller.abort();
  }, [keeper, online, shown, revision, localRevision, drawerRevision]);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    void extensionState(keeper, { kind: "read" }, signal).then(
      (entries) => {
        if (!signal.aborted) setExtensions(entries);
      },
      () => {
        if (!signal.aborted) {
          setExtensions(null);
          loadFailed();
        }
      },
    );
    return () => controller.abort();
  }, [keeper, online, revision, localRevision]);

  useEffect(() => {
    if (!online || (!owner && !shown)) return;
    const controller = new AbortController();
    const { signal } = controller;
    void roomGizmoRequests(keeper, signal, owner).then(
      (requests) => {
        if (!signal.aborted) receive(requests);
      },
      () => {
        if (!signal.aborted) loadFailed();
      },
    );
    return () => controller.abort();
  }, [keeper, online, owner, localRevision, revision, shown]);

  async function installExtension(extension: Extension) {
    setExtensions(await extensionState(keeper, { kind: "install", extension }));
    setLocalRevision((value) => value + 1);
  }
  async function install(url: string) {
    const piece = await installGizmo(keeper, url);
    setLocalRevision((value) => value + 1);
    setPieces((previous) => [...(previous ?? []).filter((item) => item.url !== piece.url), piece]);
    return piece;
  }
  async function remove(url: string) {
    await removeGizmo(keeper, url);
    setLocalRevision((value) => value + 1);
    setPieces((previous) => previous?.filter((piece) => piece.url !== url) ?? []);
    setArrival((previous) => (previous === url ? undefined : previous));
  }
  function remember(entry: GizmoRequest) {
    setLocalRevision((value) => value + 1);
    known.current = [...known.current.filter((item) => item.id !== entry.id), entry];
    setEntries(known.current);
  }
  async function request(url: string) {
    const entry = await changeGizmoRequest(keeper, { url });
    remember(entry);
    return entry.status;
  }
  async function review(id: number, action: GizmoDecision["action"]) {
    const entry = await changeGizmoRequest(keeper, { id, action });
    if (entry.installedUrl && action === "approve") {
      setArrival(entry.installedUrl);
    }
    remember(entry);
    return entry;
  }
  return {
    pieces,
    entries,
    failed: failed || inventoryFailed,
    arrival,
    install,
    remove,
    request,
    review,
    extensions,
    setExtensions,
    installExtension,
  };
}

function usePendingRequest(entries: GizmoRequest[], enabled: boolean, shown: boolean) {
  const [dismissed, setDismissed] = useState<Set<number>>(() => new Set());
  const [wasShown, setWasShown] = useState(shown);
  if (wasShown !== shown) {
    setWasShown(shown);
    if (shown) setDismissed(new Set());
  }
  return {
    pending: enabled
      ? entries.find((entry) => entry.status === "pending" && !dismissed.has(entry.id))
      : undefined,
    dismiss: (id: number) => setDismissed((previous) => new Set(previous).add(id)),
  };
}

function requestsWith(entries: GizmoRequest[], status: GizmoRequest["status"]) {
  return entries.flatMap((entry) => (entry.status === status ? [entry.url] : []));
}

export function BoardGizmoGallery({
  editor,
  online,
  deck,
  keeper,
  revision,
  drawerRevision,
  anchor,
}: {
  editor: Editor;
  online: boolean;
  deck: DeckActions;
  keeper: PassKeeper;
  revision: number;
  drawerRevision: number;
  anchor: HTMLDivElement | null;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const { copy, open, panel, person } = useBoardUi();
  const shown = panel === "gizmos";
  const {
    pieces,
    entries,
    failed,
    arrival,
    install,
    remove,
    request,
    review,
    extensions,
    setExtensions,
    installExtension,
  } = useGizmoInventory(keeper, online, person.owner, shown, revision, drawerRevision);
  const { pending, dismiss } = usePendingRequest(entries, person.owner && online, shown);
  const actions = person.owner ? { install, remove, installExtension } : { request };
  const history = person.owner ? [] : entries;
  async function saveDrawer(update: DrawerCommit) {
    const response = await fetch(keeper.room + "/gizmo-drawer-state", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await keeper.pass()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(update),
      signal: AbortSignal.timeout(12_000),
    });
    return response.ok;
  }
  async function decide(id: number, action: GizmoDecision["action"]) {
    const entry = await review(id, action);
    if (entry.status === "installed") open("gizmos");
  }
  return (
    <>
      {shown && (
        <GizmoDrawer
          editor={editor}
          online={online}
          deck={deck}
          pieces={pieces ?? []}
          saveDrawer={saveDrawer}
          status={failed ? copy.gizmoLoadFailed : pieces === null ? copy.loading : ""}
          marketplace={registry}
          arrival={arrival}
          declined={requestsWith(history, "declined")}
          requested={requestsWith(history, "pending")}
          {...(pieces && actions)}
        >
          {!!extensions?.length && <div ref={setSlot} />}
        </GizmoDrawer>
      )}
      {online &&
        extensions?.map((entry) => (
          <OwlbearBoard
            key={entry.id}
            editor={editor}
            keeper={keeper}
            state={entry}
            changed={setExtensions}
            slot={slot}
            anchor={anchor}
          />
        ))}
      {pending && (
        <GizmoRequestDialog
          key={pending.id}
          entry={pending}
          onDismiss={() => dismiss(pending.id)}
          onDecision={(action) => decide(pending.id, action)}
        />
      )}
    </>
  );
}
