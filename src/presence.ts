import { createUserId, InstancePresenceRecordType } from "@tldraw/tlschema";

import type { PrivateBoardSockets } from "./private-board-sockets";
import type { BoardUserState } from "./room-contract";
import type { SocketSnapshotState } from "./socket-snapshot";

export type Stamp = { avatar: string | null; name: string; sub: string };

/** Stamps the verified identity onto a presence push instead of trusting client fields. */
export function stampPresence(message: unknown, stamp: Stamp): void {
  if (typeof message !== "object" || message === null || !("presence" in message)) return;
  const { presence } = message;
  if (!Array.isArray(presence)) return;
  const [op, value] = presence as [unknown, unknown];
  if (typeof value !== "object" || value === null) return;
  const fields = value as Record<string, unknown>;
  if (op === "put") {
    fields.userId = createUserId(stamp.sub);
    fields.userName = stamp.name;
    fields.meta = { avatar: stamp.avatar };
  } else {
    // WARNING: Accepting identity fields in a presence patch would let a client impersonate another person.
    delete fields.userId;
    delete fields.userName;
    delete fields.meta;
  }
}

export function activeBoardUsers(
  sessions: {
    isConnected: boolean;
    meta: Pick<Stamp, "name" | "sub"> & { sessionHash?: string };
    sessionId: string;
  }[],
  sockets: ReadonlyMap<string, SocketSnapshotState>,
  privateSockets: Pick<PrivateBoardSockets, "mayUse">,
) {
  const active = new Map<string, { at: number; state: BoardUserState }>();
  for (const { isConnected, meta, sessionId } of sessions) {
    const connection = sockets.get(sessionId);
    if (!isConnected || !connection || connection.socket.readyState !== WebSocket.OPEN) continue;
    if (!privateSockets.mayUse(connection.socket, meta.sessionHash)) continue;
    const record = connection.snapshot?.presenceRecord;
    const presence =
      record?.typeName === "instance_presence"
        ? InstancePresenceRecordType.validator.validate(record)
        : null;
    const userId = createUserId(meta.sub);
    const at = presence?.lastActivityTimestamp ?? (presence ? 0 : -1);
    if ((active.get(userId)?.at ?? -Infinity) > at) continue;
    active.set(userId, {
      at,
      state: {
        camera: presence?.camera ?? null,
        name: meta.name,
        pageId: presence?.currentPageId ?? null,
        screenBounds: presence?.screenBounds ?? null,
        selectedShapeIds: presence?.selectedShapeIds ?? [],
        userId,
      },
    });
  }
  return Array.from(active.values(), ({ state }) => state);
}
