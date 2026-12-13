import { TLRemoteSyncError, TLSyncErrorCloseEventReason, useSync } from "@tldraw/sync";
import { getDefaultUserPresence } from "@tldraw/tlschema";
import { useEffect, useMemo, useState } from "react";
import { atom, createUserId, type TLUserStore, UserRecordType } from "tldraw";

import type { BoardFiles } from "./assets";
import type { PassKeeper } from "./bootstrap";
import type { Rolls } from "./rolls";
import type { StoredText } from "./stored-text";

import { boardSchema } from "../../src/board-schema";
import { gizmoRemoval } from "../../src/gizmo-contract";
import { sdkEvent } from "../../src/owlbear-installation";
import { pinMessage } from "../../src/pin";
import { type PingLine, pingMessage } from "../../src/ping";
import { type BoardView, summonMessage } from "../../src/summon";
import { textNotice } from "../../src/text-result";
import { boardThemes } from "./ink";

export type Refusal = "full" | "gone" | "link-reset";

const REFUSALS: Partial<Record<string, Refusal>> = {
  [TLSyncErrorCloseEventReason.FORBIDDEN]: "link-reset",
  [TLSyncErrorCloseEventReason.NOT_FOUND]: "gone",
  [TLSyncErrorCloseEventReason.ROOM_FULL]: "full",
};

export const refusalOf = (error: Error): Refusal | null =>
  error instanceof TLRemoteSyncError ? (REFUSALS[error.reason] ?? null) : null;

// WARNING: tldraw treats a full room as terminal. Retry it here so a slot opening can admit the person.
const FULL_RETRY_MS = 15_000;

export function useBoardStore({
  active,
  color,
  files,
  keeper,
  removeGizmo,
  receiveChat,
  receivePing,
  receivePin,
  receiveSummon,
  rolls,
  texts,
}: {
  active: boolean;
  color: string;
  files: BoardFiles;
  keeper: PassKeeper;
  removeGizmo: (url: string) => void;
  receiveChat: (message: unknown) => void;
  receivePing: (line: PingLine) => void;
  receivePin: (id: string) => void;
  receiveSummon: (view: BoardView) => void;
  rolls: Rolls;
  texts: StoredText;
}) {
  const { person } = keeper.bootstrap;
  const [attempt, setAttempt] = useState(0);

  const [drawerRevision, setDrawerRevision] = useState(0);
  const [gizmoRevision, setGizmoRevision] = useState(0);
  const { receive } = rolls;
  // WARNING: useSync reconnects when this object changes, so recreating it on every render causes a loop.
  const syncOptions = useMemo(() => {
    const users: TLUserStore = {
      currentUser: atom(
        "board person",
        UserRecordType.create({ color, id: createUserId(person.id), name: person.name }),
      ),
    };
    return {
      assets: files.store,
      attempt,
      onCustomMessageReceived: (message: unknown) => {
        if (message === "gizmo-drawer-changed") setDrawerRevision((value) => value + 1);
        if (gizmoRemoval.isValid(message)) removeGizmo(message.gizmoRemoved);
        if (message === "gizmos-changed" || gizmoRemoval.isValid(message))
          setGizmoRevision((value) => value + 1);
        if (sdkEvent.isValid(message))
          keeper.extensionEvents.dispatchEvent(
            new CustomEvent(message.owlbear, { detail: message }),
          );
        receive(message);
        receiveChat(message);
        if (pingMessage.isValid(message)) receivePing(message.message);
        if (summonMessage.isValid(message)) receiveSummon(message);
        if (pinMessage.isValid(message)) receivePin(message.id);
        if (textNotice.isValid(message)) texts.note(message);
      },
      schema: boardSchema,
      themes: boardThemes,
      uri: async () => keeper.socketUri(),
      users,
    };
  }, [
    attempt,
    color,
    files,
    keeper,
    person,
    receive,
    removeGizmo,
    receiveChat,
    receivePing,
    receivePin,
    receiveSummon,
    texts,
  ]);
  const store = useSync({
    ...syncOptions,
    getUserPresence: active ? getDefaultUserPresence : () => null,
  });
  const refusal = store.status === "error" ? refusalOf(store.error) : null;

  useEffect(() => {
    if (refusal === "gone" || refusal === "link-reset") keeper.end(refusal);
    if (refusal !== "full") return;
    const retry = setTimeout(() => setAttempt((count) => count + 1), FULL_RETRY_MS);
    return () => clearTimeout(retry);
  }, [keeper, refusal]);

  return { refusal, store, gizmoRevision, drawerRevision };
}
