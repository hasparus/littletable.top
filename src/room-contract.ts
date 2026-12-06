import type { TLRecord } from "@tldraw/tlschema";

// The contract between the board's room and a Worker bound to it (the MCP
// Worker): what is asked, what is answered. Types only, so either side and
// the tests can import it without the other's runtime.

// What an assistant may do on this board, as its verified token says. The
// room refuses a grant older than its grant version (the host revoked it).
export type BoardGrant = {
  access: "read" | "write";
  board: string;
  /** The board's grant version when the host signed this; a lower one is revoked. */
  grant: number;
  /**
   * What the account the assistant acts for is on this board. Only a manager
   * (the owner is one) may connect an assistant; the room refuses any other.
   */
  role: "owner" | "manager";
  /** The board's title, as the host knows it. */
  title: string | null;
  /** A standalone grant is rechecked in the room against current D1 access. */
  standalone?: { account: string; client: string; revision: number };
};

export type DocumentScope = "document" | { page: string };

export type DocumentSnapshot = {
  clock: number;
  /** Shapes made earlier by the run asked about, oldest first. */
  created: string[];
  records: TLRecord[];
};

export type BoardUserState = {
  userId: string;
  name: string;
  pageId: string | null;
  selectedShapeIds: string[];
  camera: { x: number; y: number; z: number } | null;
  screenBounds: { x: number; y: number; w: number; h: number } | null;
};

export type DocumentDiff = {
  /** Ids the diff creates: none may exist yet. */
  absent: string[];
  puts: TLRecord[];
  removes: string[];
  /** What the run made in this diff, to remember for later calls. */
  run?: { created: string[]; id: string };
  /** The clock of the snapshot the diff was computed from. */
  since: number;
  /** Records the diff read and relied on, or overwrites: all as they were at `since`. */
  unchanged: string[];
};

export type CommitOutcome =
  | { clock: number; kind: "committed" }
  // Someone changed these since the snapshot (or, for "stale", the room no
  // longer knows what changed): read again and recompute.
  | { kind: "conflict"; records: string[]; why: "changed" | "exists" | "referenced" | "stale" }
  | { kind: "invalid"; message: string };

// The room's calls as a Worker bound to its class makes them.
// NOTE: written out because the stub's inferred types recurse through every
// tldraw record type until TypeScript gives up.
export type RoomDocumentCalls = {
  commitDocument(
    grant: BoardGrant,
    diff: DocumentDiff,
  ): Promise<"read-only" | "revoked" | CommitOutcome>;
  readDocument(
    grant: BoardGrant,
    request: { runId?: string; scope: DocumentScope },
  ): Promise<"revoked" | DocumentSnapshot>;
  proposeGizmo(
    grant: BoardGrant,
    requester: string,
    url: string,
  ): Promise<"revoked" | { id: number; status: string } | { error: string; status: number }>;
  revokeMcpGrants(board: string, version: number): Promise<void>;
};
