import type { TLPageId, TLRecord } from "@tldraw/tlschema";

import {
  DEFAULT_INITIAL_SNAPSHOT,
  DurableObjectSqliteSyncWrapper,
  type SessionStateSnapshot,
  SQLiteSyncStorage,
  TLSocketRoom,
  TLSyncErrorCloseEventCode,
  TLSyncErrorCloseEventReason,
} from "@tldraw/sync-core";
import { isPageId, isShape, TLDOCUMENT_ID } from "@tldraw/tlschema";
import { sortByIndex } from "@tldraw/utils";
import { DurableObject } from "cloudflare:workers";

import type { ThumbnailType } from "./board-thumbnail";
import type { CommentActor, CommentRequest } from "./comment-store";
import type { Roll, RollError, RollRequest } from "./dice-notation";
import type { ArtifactCommit, DrawerCommit } from "./gizmo-contract";
import type { GizmoDecision } from "./gizmo-packages";
import type { Pass } from "./pass";
import type { PingSpot } from "./ping";
import type {
  BoardGrant,
  CommitOutcome,
  DocumentDiff,
  DocumentScope,
  DocumentSnapshot,
} from "./room-contract";
import type { SearchList } from "./search-list";
import type { SummonRequest } from "./summon";
import type { EngineKey, Reading, TextListing } from "./text-result";

import { DiceWorld, dieOnTray, type TraySnapshot } from "../client/src/dice-world";
import { LANDING_PAGE_NAME } from "../client/src/front-copy";
import { AVATAR, copyAvatar, hostRule, logAvatar } from "./avatars";
import { type BoardColor, isBoardColor } from "./board-palette";
import { boardSchema } from "./board-schema";
import { boardSeat } from "./board-seat";
import { type ChatMessage, MAX_CHAT_MESSAGES_PER_MINUTE, rollCommand } from "./chat";
import { appendChat, openChat, recentChat } from "./chat-store";
import { changeDeck, type DeckCommand } from "./deck";
import { addRollColumns, drawSeed, rollDie } from "./dice";
import { evaluateExpression } from "./dice-evaluation";
import { InvalidRoll, parseExpression } from "./dice-expression";
import {
  FileLedger,
  type FileRefusal,
  publicationKey,
  sha256Hex,
  type StoredFile,
} from "./file-store";
import { changeRound, type GizmoAction, GizmoActions } from "./gizmo-actions";
import { changeArtifact } from "./gizmo-artifact";
import { gizmoProblem, GizmoRequests } from "./gizmo-requests";
import { evaluateRule } from "./gizmo-rule-runner";
import { GizmoStore, readInstalledGizmo } from "./gizmo-store";
import { FixedWindows, Spacing } from "./limiter";
import {
  AVATAR_RETRY_MS,
  LIVE_DICE_MS,
  MIN_PING_INTERVAL_MS,
  MIN_ROLL_INTERVAL_MS,
  ROLL_LOG_LENGTH,
} from "./limits";
import { type TrackerCommand, updateTracker } from "./owlbear-installation";
import { PINNABLE } from "./pin";
import { activeBoardUsers, stampPresence } from "./presence";
import { PrivateBoardSockets } from "./private-board-sockets";
import {
  expirePublicShapes,
  preservesPublicShapeAge,
  PUBLIC_SWEEP_MS,
  publicFileReferences,
  separatePublicSiblingIndices,
  stampPublicShape,
} from "./public-board-expiry";
import { archiveExtraPublicPages } from "./public-board-pages";
import {
  discardLandingPageDeletion,
  isPublicSignature,
  type LandingPageMessage,
  placePublicSignature,
  PUBLIC_SIGNATURE_GROUP,
} from "./public-signature";
import { openRoomAllowances } from "./room-allowance";
import { RoomAssistantGrants } from "./room-assistant-grants";
import { RoomDocument } from "./room-document";
import { type ImagePlacement, storeAndPlaceImage } from "./room-image";
import { closeRoomSessions } from "./room-sessions";
import { isSecretLayer } from "./secret-layer";
import {
  readSocketAttachment,
  saveSocketSnapshot,
  SOCKET_SNAPSHOT_PREFIX,
  type SocketAttachment,
  type SocketSnapshotState,
} from "./socket-snapshot";
import {
  type Claim,
  type ClaimRequest,
  type StoredText,
  TextLedger,
  type TextRefusal,
} from "./text-store";
import { type ThumbnailWrite, writeThumbnail } from "./thumbnail-store";

type Env = {
  GizmoRules?: WorkerLoader;
  BOARD_DATA_SCOPE?: string;
  BoardRoom: DurableObjectNamespace<BoardRoom>;
  DB?: D1Database;
  Files: R2Bucket;
};

export type Refusal = "full" | "link-reset" | "too-fast";

// WARNING: tldraw retries ordinary closes. Code 4099 passes the final reason to useSync.
const SOCKET_REFUSAL = {
  full: TLSyncErrorCloseEventReason.ROOM_FULL,
  "link-reset": TLSyncErrorCloseEventReason.FORBIDDEN,
  "session-conflict": TLSyncErrorCloseEventReason.FORBIDDEN,
};

/** Account board IDs are alphanumeric, so they cannot collide with this room name. */
export const PUBLIC_BOARD = "public-lobby";
const PUBLIC_EXPIRY_ENABLED = "publicExpiryEnabled";
const PUBLIC_LANDING_PAGE_NAMED = "publicLandingPageNamed";
const PUBLIC_EXTRA_PAGES_ARCHIVED = "publicExtraPagesArchived";
const PUBLIC_ORDER_NORMALIZED = "publicOrderNormalized";
const PUBLIC_SIGNATURE_PAGE = "publicSignaturePage";
const RETIRED = "retired";
const CONNECT_TIMEOUT_MS = 10_000;

export const PASS_HEADER = "X-Board-Pass";
export const AVATAR_HEADER = "X-Board-Avatar";

export type AvatarSource = { hostOrigin: string; mode: "hosted" } | { mode: "standalone" };

type Person = Pick<Pass, "link" | "name" | "owner" | "sessionHash" | "sub"> & {
  avatar: string | null;
};
type RoomSocket = SocketSnapshotState & {
  connectTimer?: ReturnType<typeof setTimeout>;
};
type RollCompletion =
  | { refusal: Refusal }
  | { error: RollError }
  | { roll: Roll; message: ChatMessage | null };

type DrawingRoom = { drawing: SQLiteSyncStorage<TLRecord>; room: TLSocketRoom<TLRecord, Person> };
type PublicDrawing = Extract<TLRecord, { typeName: "shape" }>;

function log(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ event, ...fields }));
}

function kind(sub: string): "guest" | "member" {
  return sub.startsWith("g:") ? "guest" : "member";
}

export class BoardRoom extends DurableObject<Env> {
  private readonly assistantGrants: RoomAssistantGrants;
  private document!: RoomDocument;
  private drawingRoom?: DrawingRoom;
  private readonly sockets = new Map<string, RoomSocket>();
  private readonly privateSockets: PrivateBoardSockets;
  private publicExpiryEnabled = false;
  private publicSignaturePage?: TLPageId;
  private retired = false;
  private destruction?: Promise<void>;
  private rollSpacing = new Spacing(MIN_ROLL_INTERVAL_MS);
  private chatWindows = new FixedWindows();
  private pingSpacing = new Spacing(MIN_PING_INTERVAL_MS);
  private files!: FileLedger;
  private texts!: TextLedger;
  private gizmos!: GizmoStore;
  private readonly gizmoActions = new GizmoActions();
  private readonly gizmoActionWindows = new FixedWindows();
  private gizmoRequests!: GizmoRequests;
  private readonly textUploads = new Map<string, number>();
  private thumbnailPending = false;
  private readonly pendingUploads = new Set<Promise<unknown>>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.assistantGrants = new RoomAssistantGrants(ctx.storage.sql, env.DB, env.BOARD_DATA_SCOPE);
    this.privateSockets = new PrivateBoardSockets(ctx.storage, env.DB, (socket) => {
      const saved = readSocketAttachment<Person>(socket);
      return saved?.person.sessionHash;
    });
    this.open();
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'),
    );
    const sockets = ctx.getWebSockets();
    if (this.privateSockets.hasSessions(sockets)) {
      void ctx.blockConcurrencyWhile(async () => {
        await this.privateSockets.refresh(sockets);
        this.restoreSockets(sockets);
      });
    } else {
      this.restoreSockets(sockets);
    }
  }

  // WARNING: After deleteAll, the cached room still refers to rows whose tables were dropped.
  private open() {
    const { sql } = this.ctx.storage;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY CHECK (id = 1), link INTEGER NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS rolls (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, sub TEXT NOT NULL, name TEXT NOT NULL, dice TEXT NOT NULL, seed INTEGER, expression TEXT, outcome TEXT, chat INTEGER, color TEXT)",
    );
    addRollColumns(sql);
    this.ctx.storage.transactionSync(() => openChat(sql));
    openRoomAllowances(sql);
    sql.exec(
      "CREATE TABLE IF NOT EXISTS people (sub TEXT PRIMARY KEY, source TEXT, avatar TEXT, checked_at INTEGER NOT NULL)",
    );
    this.assistantGrants.open();
    this.document = new RoomDocument(sql, () => this.drawing);
    this.publicExpiryEnabled = this.ctx.storage.kv.get(PUBLIC_EXPIRY_ENABLED) === true;
    this.publicSignaturePage = this.ctx.storage.kv.get<TLPageId>(PUBLIC_SIGNATURE_PAGE);
    this.retired = this.ctx.storage.kv.get(RETIRED) === true;
    this.drawingRoom = undefined;
    this.rollSpacing = new Spacing(MIN_ROLL_INTERVAL_MS);
    this.chatWindows = new FixedWindows();
    this.pingSpacing = new Spacing(MIN_PING_INTERVAL_MS);
    // WARNING: The image ledger queries the texts table for its quota, so initialize that table first.
    this.gizmos = new GizmoStore(sql, (url, init) => this.fetchGizmoFile(url, init));
    this.gizmoRequests = new GizmoRequests(sql);
    this.texts = new TextLedger(sql, this.env.Files);
    this.files = new FileLedger(sql, this.env.Files);
  }

  private get drawing(): SQLiteSyncStorage<TLRecord> {
    return this.openDrawing().drawing;
  }

  private get room(): TLSocketRoom<TLRecord, Person> {
    return this.openDrawing().room;
  }

  // WARNING: Applying the seed name to existing drawings would overwrite a saved page name.
  private openDrawing(firstPageName?: string): DrawingRoom {
    if (this.drawingRoom !== undefined) return this.drawingRoom;
    const sql = new DurableObjectSqliteSyncWrapper(this.ctx.storage, { tablePrefix: "tldraw_" });
    const snapshot =
      firstPageName !== undefined && !SQLiteSyncStorage.hasBeenInitialized(sql)
        ? {
            ...DEFAULT_INITIAL_SNAPSHOT,
            documents: DEFAULT_INITIAL_SNAPSHOT.documents.map((record) =>
              record.state.typeName === "page"
                ? { ...record, state: { ...record.state, name: firstPageName } }
                : record,
            ),
          }
        : undefined;
    const drawing = new SQLiteSyncStorage<TLRecord>({ snapshot, sql });
    const { kv } = this.ctx.storage;
    const landing = this.publicSignaturePage;
    if (landing !== undefined && kv.get(PUBLIC_EXTRA_PAGES_ARCHIVED) !== true) {
      drawing.transaction((store) => archiveExtraPublicPages(store, this.ctx.storage.sql, landing));
      kv.put(PUBLIC_EXTRA_PAGES_ARCHIVED, true);
    }
    if (this.publicExpiryEnabled && kv.get(PUBLIC_ORDER_NORMALIZED) !== true) {
      drawing.transaction(separatePublicSiblingIndices);
      kv.put(PUBLIC_ORDER_NORMALIZED, true);
    }
    const room = new TLSocketRoom<TLRecord, Person>({
      schema: boardSchema,
      // WARNING: tldraw's periodic idle polling keeps the object awake even with no sockets.
      clientTimeout: Infinity,
      authorizeRecord: {
        page: (write) => {
          if (write.type === "delete") return write.prev;
          if (this.publicSignaturePage !== undefined && write.type === "create") return null;
          return write.next;
        },
        shape: (write) => {
          const record = write.type === "delete" ? write.prev : write.next;
          if (!this.publicExpiryEnabled) return record;
          if (isPublicSignature(record.id) || record.parentId === PUBLIC_SIGNATURE_GROUP) {
            return null;
          }
          if (write.type === "delete") return record;
          if (isPageId(record.parentId) && record.parentId !== this.publicSignaturePage)
            return null;
          if (write.type === "create") return stampPublicShape(record, Date.now());
          return preservesPublicShapeAge(write.prev, record) ? record : null;
        },
      },
      onCommittedChanges: ({ diff }) => {
        if (!this.publicExpiryEnabled) return;
        const parents = new Set<PublicDrawing["parentId"]>();
        const moved = new Set<PublicDrawing["id"]>();
        for (const put of Object.values(diff.puts)) {
          const [before, after] = Array.isArray(put) ? put : [undefined, put];
          if (
            after.typeName === "shape" &&
            (before?.typeName !== "shape" ||
              before.parentId !== after.parentId ||
              before.index !== after.index)
          ) {
            parents.add(after.parentId);
            moved.add(after.id);
          }
        }
        if (parents.size > 0) {
          drawing.transaction((store) => separatePublicSiblingIndices(store, parents, moved));
        }
      },
      // WARNING: The hook type omits the parsed message that tldraw applies to room state.
      onAfterReceiveMessage: (received) => {
        const { message } = received as typeof received & { message?: LandingPageMessage };
        stampPresence(message, received.meta);
        if (this.publicSignaturePage !== undefined) {
          discardLandingPageDeletion(message, this.publicSignaturePage);
        }
      },
      storage: drawing,
    });
    this.drawingRoom = { drawing, room };
    return this.drawingRoom;
  }

  initializeDrawing(firstPageName: string): void {
    if (!this.retired) this.openDrawing(firstPageName);
  }

  private link(): number {
    const [row] = this.ctx.storage.sql.exec("SELECT link FROM board").toArray();
    return row === undefined ? 0 : (row.link as number);
  }

  // WARNING: A fresh pass can arrive before the host notifies the room of a link reset.
  private admit(pass: Pass): "link-reset" | null {
    if (this.retired || this.destruction !== undefined) return "link-reset";
    const current = this.link();
    if (pass.link < current) return "link-reset";
    if (pass.link > current) this.moveLink(pass.board, pass.link);
    return null;
  }

  /** Advances the link version and evicts sessions still using an older one. */
  moveLink(board: string, link: number): void {
    if (this.retired || this.destruction !== undefined || link <= this.link()) return;
    this.assistantGrantsChanged();
    this.ctx.storage.sql.exec(
      "INSERT INTO board (id, link) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET link = excluded.link",
      link,
    );
    log("board.link_reset", { board, link });
    closeRoomSessions(
      this.drawingRoom?.room,
      TLSyncErrorCloseEventReason.FORBIDDEN,
      (person) => person.link < link,
    );
  }

  // WARNING: WebSockets cannot cross Durable Object RPC. Forward the upgrade request with the verified pass.
  override fetch(request: Request): Promise<Response> | Response {
    const pass: Pass = JSON.parse(request.headers.get(PASS_HEADER)!);
    if (!isSecretLayer(pass.board)) return this.connectRoom(request, pass);
    const { sessionHash } = pass;
    if (sessionHash === undefined) return new Response("Forbidden", { status: 403 });

    // WARNING: Keep authorization and acceptance in the same input gate as logout.
    return this.ctx.blockConcurrencyWhile(async () => {
      const access = await this.privateSockets.authorize(sessionHash);
      if (access === "unavailable") return new Response("Service unavailable", { status: 503 });
      if (access === "revoked") return new Response("Forbidden", { status: 403 });
      return this.connectRoom(request, pass, sessionHash);
    });
  }

  disconnectSession(hash: string): void {
    this.privateSockets.revoke(hash);
    closeRoomSessions(
      this.drawingRoom?.room,
      TLSyncErrorCloseEventReason.FORBIDDEN,
      (person) => person.sessionHash === hash,
    );
  }

  private async connectRoom(request: Request, pass: Pass, sessionHash?: string): Promise<Response> {
    const tabId = new URL(request.url).searchParams.get("sessionId")!;
    const key = new TextEncoder().encode(JSON.stringify([tabId, pass.sub]));
    const scopedId = await sha256Hex(key.buffer);
    const avatar = request.headers.get(AVATAR_HEADER) || null;
    const seat = this.admit(pass) ?? boardSeat(this.room.getSessions(), tabId, scopedId, pass.sub);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    if (typeof seat === "string") {
      log("board.refused", { board: pass.board, person: kind(pass.sub), reason: seat });
      server.close(
        TLSyncErrorCloseEventCode,
        this.retired ? TLSyncErrorCloseEventReason.NOT_FOUND : SOCKET_REFUSAL[seat],
      );
      return new Response(null, { status: 101, webSocket: client });
    }
    const { sessionId } = seat;
    const person: Person = {
      avatar,
      link: pass.link,
      name: pass.name,
      owner: pass.owner,
      sessionHash,
      sub: pass.sub,
    };
    const previous = this.sockets.get(sessionId);
    if (previous !== undefined) {
      clearTimeout(previous.connectTimer);
      if (previous.stored === true) this.ctx.storage.kv.delete(SOCKET_SNAPSHOT_PREFIX + sessionId);
      previous.socket.close(1012, "Session replaced");
    }
    server.serializeAttachment({ sessionId, person } satisfies SocketAttachment<Person>);
    this.sockets.set(sessionId, {
      socket: server,
      connectTimer: setTimeout(() => this.room.closeSession(sessionId), CONNECT_TIMEOUT_MS),
    });
    this.room.handleSocketConnect({
      meta: person,
      sessionId,
      socket: this.privateSockets.transport(server, person.sessionHash),
    });
    log("board.connected", {
      board: pass.board,
      people: this.room.getNumActiveSessions(),
      person: kind(pass.sub),
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  private restoreSockets(sockets: WebSocket[]) {
    const { kv } = this.ctx.storage;
    const unused = new Map(kv.list<SessionStateSnapshot>({ prefix: SOCKET_SNAPSHOT_PREFIX }));
    const link = sockets.length === 0 ? 0 : this.link();
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const saved = readSocketAttachment<Person>(socket);
      if (saved === null) continue;
      if (this.retired || saved.person.link < link) {
        socket.close(
          TLSyncErrorCloseEventCode,
          this.retired
            ? TLSyncErrorCloseEventReason.NOT_FOUND
            : TLSyncErrorCloseEventReason.FORBIDDEN,
        );
      } else if (this.privateSockets.mayUse(socket, saved.person.sessionHash)) {
        const key = SOCKET_SNAPSHOT_PREFIX + saved.sessionId;
        const inStorage = saved.stored === true;
        const snapshot = inStorage ? unused.get(key) : saved.snapshot;
        if (snapshot === undefined) {
          socket.close(1012, "Reconnecting");
          continue;
        }
        if (inStorage) unused.delete(key);
        this.sockets.set(saved.sessionId, { socket, snapshot, stored: inStorage });
        this.room.handleSocketResume({
          sessionId: saved.sessionId,
          socket: this.privateSockets.transport(socket, saved.person.sessionHash),
          meta: saved.person,
          snapshot,
        });
      }
    }
    for (const key of unused.keys()) kv.delete(key);
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    const saved = readSocketAttachment<Person>(socket);
    if (saved === null) return;
    const connection = this.sockets.get(saved.sessionId);
    if (connection?.socket !== socket) return;
    if (!this.privateSockets.mayUse(socket, saved.person.sessionHash)) return;
    this.room.handleSocketMessage(saved.sessionId, message);
    const compact = this.room.getSessionSnapshot(saved.sessionId);
    if (compact === null) return;
    clearTimeout(connection.connectTimer);
    connection.connectTimer = undefined;
    // WARNING: Peers already have the full presence record and the next client patch is relative to it.
    const snapshot = { ...compact };
    if (compact.presenceId !== null) {
      const room = this.room as TLSocketRoom<TLRecord, Person> & {
        getPresenceRecords(): Record<string, TLRecord>;
      };
      snapshot.presenceRecord = room.getPresenceRecords()[compact.presenceId] ?? null;
    }
    if (!saveSocketSnapshot(this.ctx.storage.kv, connection, saved, snapshot, compact)) {
      this.room.closeSession(saved.sessionId, TLSyncErrorCloseEventReason.UNKNOWN_ERROR);
    }
  }

  override webSocketClose(socket: WebSocket) {
    const saved = readSocketAttachment<Person>(socket);
    if (saved === null) return;
    const { person, sessionId, snapshot } = saved;
    const connection = this.sockets.get(sessionId);
    if (connection === undefined) {
      // WARNING: A disconnect can wake the room after getWebSockets has already dropped that socket.
      if (snapshot?.presenceRecord == null) return;
      this.room.handleSocketResume({
        sessionId,
        socket: this.privateSockets.transport(socket, person.sessionHash),
        meta: person,
        snapshot,
      });
    } else {
      if (connection.socket !== socket) return;
      clearTimeout(connection.connectTimer);
      if (connection.stored === true) {
        this.ctx.storage.kv.delete(SOCKET_SNAPSHOT_PREFIX + sessionId);
      }
      this.sockets.delete(sessionId);
    }
    this.room.handleSocketClose(sessionId);
  }

  override webSocketError(socket: WebSocket) {
    this.webSocketClose(socket);
  }

  roll(pass: Pass, request: RollRequest) {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    const result = this.rollWithChat(pass, request);
    if ("refusal" in result) return result.refusal;
    return "error" in result ? result : result.roll;
  }

  // WARNING: Callers admit the pass first; this does not check it again.
  private rollWithChat: (pass: Pass, request: RollRequest, inChat?: boolean) => RollCompletion = (
    pass,
    request,
    inChat = false,
  ) => {
    const expression = "expression" in request ? request.expression : undefined;
    const formula = expression === undefined ? null : parseExpression(expression);
    if (formula !== null && "error" in formula) return formula;
    const at = Date.now();
    if (!this.rollSpacing.take(pass.sub, at)) return { refusal: "too-fast" };

    const { storage } = this.ctx;
    const { sql } = storage;
    const rerollOf = "rerollOf" in request ? request.rerollOf : undefined;
    const journal = this.trayJournal(at);
    let { color } = request;
    if (rerollOf !== undefined && "dice" in request) {
      const picked = dieOnTray(journal, rerollOf, at);
      if (!picked || request.dice.length !== 1 || picked.sides !== request.dice[0])
        return { error: "stale-roll" };
      color = picked.color;
    }

    let dice: Roll["dice"];
    let outcome: Roll["outcome"];
    try {
      if ("dice" in request) dice = request.dice.map((sides) => ({ sides, value: rollDie(sides) }));
      else ({ dice, outcome } = evaluateExpression(formula!, rollDie));
    } catch (error) {
      if (error instanceof InvalidRoll) return { error: error.reason };
      throw error;
    }

    const seed = drawSeed();
    const launch = "launch" in request ? request.launch : undefined;
    const { aspect } = request;
    const text = expression?.trim();
    const { name, sub } = pass;
    const { roll, message } = storage.transactionSync(() => {
      const row = sql
        .exec(
          "INSERT INTO rolls (at, sub, name, dice, seed, expression, outcome, chat, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
          at,
          sub,
          name,
          JSON.stringify(dice),
          seed,
          text ?? null,
          outcome === undefined ? null : JSON.stringify(outcome),
          inChat ? 1 : null,
          color ?? null,
        )
        .one();
      const roll: Roll = { at, dice, id: Number(row.id), name, seed, sub };
      if (color !== undefined) roll.color = color;
      if (inChat) roll.chat = true;
      if (text !== undefined) roll.expression = text;
      if (aspect !== undefined) roll.aspect = aspect;
      if (launch !== undefined) roll.launch = launch;
      if (rerollOf !== undefined) roll.rerollOf = rerollOf;
      if (outcome !== undefined) roll.outcome = outcome;
      if (journal.events.length >= 8) {
        const world = new DiceWorld();
        world.restore(journal.base);
        world.add(journal.events.shift()!);
        journal.base = world.snapshot();
      }
      journal.events.push(roll);
      storage.kv.put("dice-tray", journal);
      sql.exec("DELETE FROM rolls WHERE id <= ?", roll.id - ROLL_LOG_LENGTH);
      const message =
        inChat && text !== undefined && outcome !== undefined
          ? appendChat(sql, { at, name, sub, text, diceTotal: outcome.total })
          : null;
      return { roll, message };
    });
    for (const session of this.room.getSessions()) {
      this.room.sendCustomMessage(session.sessionId, { roll, type: "roll" });
    }
    if (message !== null) this.announceChat(message);
    log("board.rolled", { board: pass.board, dice: dice.length, person: kind(pass.sub) });
    return { roll, message };
  };

  summon(pass: Pass, { target, ...view }: SummonRequest) {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    const { room } = this;
    if (room.getRecord(view.page)?.typeName !== "page") return "page-missing" as const;
    const recipients = room
      .getSessions()
      .filter(
        (session) => session.isConnected && session.meta.sub === target && target !== pass.sub,
      );
    for (const session of recipients) {
      room.sendCustomMessage(session.sessionId, { ...view, type: "summon" });
    }
    return recipients.length === 0 ? ("participant-missing" as const) : null;
  }

  ping(pass: Pass, ping: PingSpot) {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    if (this.room.getRecord(ping.page)?.typeName !== "page") return "page-missing" as const;
    const at = Date.now();
    if (!this.pingSpacing.take(pass.sub, at)) return "too-fast";
    const { storage } = this.ctx;
    const { name, sub } = pass;
    const message = storage.transactionSync(() =>
      appendChat(storage.sql, { at, name, ping, sub, text: "" }),
    );
    this.announceChat(message);
    return message;
  }

  pin(pass: Pass, id: string) {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    const { room } = this;
    const drawn = room.getRecord(id);
    if (drawn?.typeName !== "shape" || !PINNABLE.includes(drawn.type)) return "missing" as const;
    for (const session of room.getSessions()) {
      if (!session.isConnected || session.meta.sub === pass.sub) continue;
      room.sendCustomMessage(session.sessionId, { id, type: "pin" });
    }
    return null;
  }

  private trayJournal(now: number) {
    const saved = this.ctx.storage.kv.get<{ base: TraySnapshot; events: Roll[] }>("dice-tray");
    if (saved && (saved.events.at(-1)?.at ?? 0) + LIVE_DICE_MS > now) return saved;
    return { base: new DiceWorld().snapshot(), events: [] as Roll[] };
  }

  rollTray(pass: Pass) {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    const now = Date.now();
    return { ...this.trayJournal(now), now };
  }

  rolls(pass: Pass): Refusal | Roll[] {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    return this.ctx.storage.sql
      .exec(
        "SELECT id, at, sub, name, dice, seed, expression, outcome, chat, color FROM rolls ORDER BY id",
      )
      .toArray()
      .map((row) => {
        const roll: Roll = {
          at: Number(row.at),
          dice: JSON.parse(String(row.dice)),
          id: Number(row.id),
          name: String(row.name),
          seed: row.seed === null ? null : Number(row.seed),
          sub: String(row.sub),
        };
        if (row.color !== null) roll.color = String(row.color);
        if (row.chat === 1) roll.chat = true;
        if (row.expression !== null) roll.expression = String(row.expression);
        if (row.outcome !== null) roll.outcome = JSON.parse(String(row.outcome));
        return roll;
      });
  }

  chatHistory(pass: Pass): ChatMessage[] | Refusal {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    return recentChat(this.ctx.storage.sql);
  }

  sendChat(pass: Pass, text: string, appearance: Pick<RollRequest, "aspect" | "color"> = {}) {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    if (!this.chatWindows.take(pass.sub, MAX_CHAT_MESSAGES_PER_MINUTE, 60_000)) return "too-fast";
    const expression = rollCommand(text);
    if (expression !== null) {
      const result = this.rollWithChat(pass, { ...appearance, expression }, true);
      if ("refusal" in result) return result.refusal;
      return "error" in result ? result : result.message!;
    }

    const { storage } = this.ctx;
    const { name, sub } = pass;
    const message = storage.transactionSync(() =>
      appendChat(storage.sql, { at: Date.now(), name, sub, text }),
    );
    this.announceChat(message);
    return message;
  }

  private announceChat(message: ChatMessage) {
    for (const session of this.room.getSessions()) {
      this.room.sendCustomMessage(session.sessionId, { message, type: "chat" });
    }
  }

  /**
   * Returns the stored avatar hash. A host-signed pass can request a fresh copy
   * from its own origin when the URL changes or the failure cooldown elapses.
   */
  async personAvatar(pass: Pass, source: AvatarSource): Promise<string | null> {
    if (this.admit(pass) !== null) return null;
    const { sql } = this.ctx.storage;
    const [known] = sql
      .exec<{ source: string | null; avatar: string | null; checked_at: number }>(
        "SELECT source, avatar, checked_at FROM people WHERE sub = ?",
        pass.sub,
      )
      .toArray();
    const now = Date.now();
    let avatar: string | null = null;
    if (pass.avatar === null) {
      if (known === undefined) return null;
    } else if (source.mode === "standalone") {
      avatar = AVATAR.test(pass.avatar) ? pass.avatar : null;
    } else if (
      known?.source === pass.avatar &&
      (known.avatar !== null || now - known.checked_at < AVATAR_RETRY_MS)
    ) {
      return known.avatar;
    } else {
      const copy = await copyAvatar({
        bucket: this.env.Files,
        rule: hostRule(source.hostOrigin),
        url: pass.avatar,
      });
      logAvatar({ copy, mode: "hosted", person: kind(pass.sub) });
      avatar = "hash" in copy ? copy.hash : null;
    }
    sql.exec(
      "INSERT INTO people (sub, source, avatar, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT (sub) DO UPDATE SET source = excluded.source, avatar = excluded.avatar, checked_at = excluded.checked_at",
      pass.sub,
      pass.avatar,
      avatar,
      now,
    );
    return avatar;
  }

  hasAvatar(hash: string): boolean {
    return (
      this.ctx.storage.sql.exec("SELECT 1 FROM people WHERE avatar = ?", hash).toArray().length > 0
    );
  }

  deck(pass: Pass, command: DeckCommand) {
    if (this.admit(pass) !== null) return "link-reset";
    const { kv, sql } = this.ctx.storage;
    return this.drawing.transaction((store) =>
      changeDeck(
        store,
        {
          get: (key) => kv.get(key),
          set: (key, value) => {
            kv.put(key, value);
          },
          delete: (key) => {
            kv.delete(key);
          },
        },
        (url) => readInstalledGizmo(sql, url),
        command,
      ),
    ).result;
  }

  pressGizmo(pass: Pass, command: GizmoAction) {
    if (this.admit(pass) !== null) return gizmoProblem(403, "Forbidden");
    if (!this.gizmoActionWindows.take("board", 120, 60_000))
      return gizmoProblem(429, "Too many rule actions");
    const loader = this.env.GizmoRules;
    if (!loader) return gizmoProblem(503, "Rule runtime unavailable");
    const store = this.gizmos;
    return store.trackRemoval((available) =>
      this.gizmoActions.dispatch(() =>
        changeRound(
          this.drawing,
          this.ctx.storage,
          command,
          (url) => this.gizmos === store && this.admit(pass) === null && (!url || available(url)),
          (source, round) => evaluateRule(loader, source, round),
        ),
      ),
    );
  }

  saveDrawerArtifact(pass: Pass, command: DrawerCommit) {
    if (this.admit(pass) !== null) return 403;
    if (!this.gizmoActionWindows.take("drawer:" + pass.sub, 120, 60_000)) return 429;
    if (!this.ctx.storage.transactionSync(() => this.gizmos.saveDrawer(command))) return 409;
    this.broadcastGizmo("gizmo-drawer-changed");
    return 204;
  }

  saveArtifact(pass: Pass, command: ArtifactCommit) {
    if (this.admit(pass) !== null) return 403;
    if (!this.gizmoActionWindows.take("artifact:" + pass.sub, 120, 60_000)) return 429;
    return this.drawing.transaction((store) =>
      changeArtifact(store, command, (url) => readInstalledGizmo(this.ctx.storage.sql, url)),
    ).result
      ? 204
      : 409;
  }

  protected fetchGizmoFile(url: string, init: RequestInit) {
    return fetch(url, init);
  }

  owlbearTracker(pass: Pass, publisher: string, command: TrackerCommand) {
    if (
      this.admit(pass) !== null ||
      (command.kind !== "read" && (!pass.owner || kind(pass.sub) !== "member"))
    )
      return "forbidden" as const;
    const result = updateTracker(this.ctx.storage.kv, publisher, command);
    if (command.kind !== "read" && result !== "uninstalled") this.broadcastGizmo("gizmos-changed");
    return result;
  }

  listGizmos(pass: Pass) {
    return this.admit(pass) ?? this.gizmos.list();
  }

  private broadcastGizmo(
    message: "gizmos-changed" | "gizmo-drawer-changed" | { gizmoRemoved: string },
  ) {
    for (const session of this.room.getSessions()) {
      this.room.sendCustomMessage(session.sessionId, message);
    }
  }

  listGizmoRequests(pass: Pass, pendingOnly: boolean, before: number | null) {
    return (
      this.admit(pass) ??
      this.gizmoRequests.list(
        pass.owner && kind(pass.sub) === "member" ? null : pass.sub,
        null,
        pendingOnly,
        before,
      )
    );
  }

  requestGizmo(pass: Pass, url: string) {
    if (this.admit(pass) !== null) return gizmoProblem(403, "Forbidden");
    return this.gizmoRequests.submit(pass, url, () => this.broadcastGizmo("gizmos-changed"));
  }

  async reviewGizmo(pass: Pass, { id, action }: GizmoDecision) {
    if (!pass.owner || kind(pass.sub) !== "member" || this.admit(pass) !== null)
      return gizmoProblem(403, "Forbidden");
    const requests = this.gizmoRequests;
    const [current] = requests.list(null, id);
    if (!current) return gizmoProblem(404, "Unknown request");
    if (current.status === (action === "approve" ? "installed" : "declined")) return current;
    if (current.status !== "pending") return gizmoProblem(409, "Request already resolved");
    if (action === "decline") {
      requests.decline(id);
      this.broadcastGizmo("gizmos-changed");
    } else {
      const result = await this.installPackage(pass, current.url, () => requests.pending(id));
      if (requests !== this.gizmoRequests || this.admit(pass) !== null)
        return gizmoProblem(403, "Forbidden");
      if ("error" in result) {
        const [latest] = requests.list(null, id);
        if (latest?.status === "installed") return latest;
        if (latest?.status === "declined") return gizmoProblem(409, "Request already resolved");
        return result;
      }
    }
    return requests.list(null, id)[0]!;
  }

  installGizmo(pass: Pass, url: string) {
    return this.installPackage(pass, url, () => true);
  }

  removeGizmo(pass: Pass, url: string) {
    if (!pass.owner || kind(pass.sub) !== "member" || this.admit(pass) !== null) return 403;
    const removed = this.ctx.storage.transactionSync(() => {
      if (!this.gizmos.remove(url)) return false;
      this.gizmoRequests.removed(url);
      return true;
    });
    if (!removed) return 400;
    this.broadcastGizmo({ gizmoRemoved: url });
    return 204;
  }

  private installPackage(pass: Pass, url: string, active: () => boolean) {
    const store = this.gizmos;
    return store.install(
      pass.board,
      url,
      () =>
        store === this.gizmos &&
        pass.owner &&
        kind(pass.sub) === "member" &&
        this.admit(pass) === null &&
        active(),
      (pinned) => {
        this.gizmoRequests.installed(url, pinned);
        this.broadcastGizmo("gizmos-changed");
      },
    );
  }

  gizmoImage(key: string, path: string, head: boolean) {
    if (this.retired) return new Response(null, { status: 404 });
    return this.gizmos.image(key, path, head);
  }

  fileAccess(pass: Pass): "link-reset" | null {
    return this.admit(pass);
  }

  async storeFile(pass: Pass, body: ArrayBuffer): Promise<"link-reset" | FileRefusal | StoredFile> {
    return this.admit(pass) ?? this.trackUpload(this.files.store(pass.board, pass.sub, body));
  }

  backgroundForSharePreview(link: number): BoardColor | null {
    if (this.retired || link < this.link()) return null;
    return this.drawing.transaction((store) => {
      const background = store.get(TLDOCUMENT_ID)?.meta.backgroundColor;
      return isBoardColor(background) ? background : "default";
    }).result;
  }

  publicationCode() {
    return this.ctx.storage.kv.get<string>("publicationCode") ?? null;
  }

  async setPublication(board: string, image: ArrayBuffer | null) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (this.retired) return null;
      const current = this.publicationCode();
      if (image === null) {
        if (current !== null) await this.env.Files.delete(publicationKey(board, current));
        this.ctx.storage.kv.delete("publicationCode");
        return null;
      }
      const code = current ?? crypto.randomUUID();
      await this.env.Files.put(publicationKey(board, code), image, {
        httpMetadata: { contentType: "image/png" },
      });
      this.ctx.storage.kv.put("publicationCode", code);
      return code;
    });
  }

  async storeThumbnail(
    board: string,
    link: number,
    body: ArrayBuffer,
    type: ThumbnailType,
  ): Promise<ThumbnailWrite> {
    if (this.retired || this.destruction !== undefined || link < this.link()) return "forbidden";
    if (this.thumbnailPending) return { retryAt: Date.now() + 5000 };
    if (link > this.link()) this.moveLink(board, link);
    this.thumbnailPending = true;
    try {
      return await this.trackUpload(
        writeThumbnail(this.ctx.storage.sql, this.env.Files, board, body, type, Date.now()),
      );
    } finally {
      this.thumbnailPending = false;
    }
  }

  private async trackUpload<T>(upload: Promise<T>): Promise<T> {
    this.pendingUploads.add(upload);
    try {
      return await upload;
    } finally {
      this.pendingUploads.delete(upload);
    }
  }

  private announceText(readings: Reading[], state: "idle" | "reading" | "stored"): void {
    if (readings.length === 0) return;
    for (const session of this.room.getSessions()) {
      this.room.sendCustomMessage(session.sessionId, { readings, state, type: "image-text" });
    }
  }

  /** Lists what the owner's search can find on this layer without opening it. */
  searchList(pass: Pass): "link-reset" | SearchList {
    return this.admit(pass) ?? this.document.searchList();
  }

  textListing(pass: Pass): "link-reset" | TextListing {
    return this.admit(pass) ?? this.texts.listing();
  }

  async recoverTexts(pass: Pass): Promise<void> {
    if (this.admit(pass) === null) await this.trackUpload(this.texts.recover(pass.board));
  }

  claimText(pass: Pass, request: ClaimRequest): Claim | Refusal | null {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    const claim = this.texts.claim(pass.sub, request);
    if (claim !== null && claim !== "too-fast") {
      this.announceText(
        claim.engines.map((engine) => ({ engine, hash: claim.hash })),
        "reading",
      );
    }
    return claim;
  }

  renewText(pass: Pass, lease: string): "link-reset" | boolean {
    return this.admit(pass) ?? this.texts.renew(pass.sub, lease);
  }

  releaseText(pass: Pass, lease: string, failed: EngineKey[]): "link-reset" | null {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    this.announceText(this.texts.release(pass.sub, lease, failed), "idle");
    return null;
  }

  async storeText(
    pass: Pass,
    { engine, hash }: Reading,
    body: ArrayBuffer,
  ): Promise<"link-reset" | StoredText | TextRefusal | { problem: string; refusal: "invalid" }> {
    const refusal = this.admit(pass);
    if (refusal !== null) return refusal;
    this.textUploads.set(hash, (this.textUploads.get(hash) ?? 0) + 1);
    try {
      const stored = await this.trackUpload(
        this.texts.store({ board: pass.board, engine, hash, sub: pass.sub }, body, {
          bytesNow: () => this.files.storedBytes(),
        }),
      );
      if (typeof stored === "object" && "body" in stored && !stored.duplicate) {
        this.announceText([{ engine, hash }], "stored");
      }
      return stored;
    } finally {
      const remaining = (this.textUploads.get(hash) ?? 1) - 1;
      if (remaining === 0) this.textUploads.delete(hash);
      else this.textUploads.set(hash, remaining);
    }
  }

  private preparePublicLandingPage(): void {
    const { kv } = this.ctx.storage;
    if (this.publicSignaturePage !== undefined) return;
    const namePage = kv.get(PUBLIC_LANDING_PAGE_NAMED) !== true;
    const page = this.drawing.transaction((store) => {
      const first = [...store.values()]
        .filter((record) => record.typeName === "page")
        .sort(sortByIndex)[0];
      if (first === undefined) return;
      if (namePage && first.name !== LANDING_PAGE_NAME) {
        store.set(first.id, { ...first, name: LANDING_PAGE_NAME });
      }
      placePublicSignature(store, first.id);
      archiveExtraPublicPages(store, this.ctx.storage.sql, first.id);
      return first.id;
    }).result;
    if (page !== undefined) {
      kv.put(PUBLIC_LANDING_PAGE_NAMED, true);
      kv.put(PUBLIC_SIGNATURE_PAGE, page);
      kv.put(PUBLIC_EXTRA_PAGES_ARCHIVED, true);
      this.publicSignaturePage = page;
    }
  }

  async schedulePublicExpiry(): Promise<void> {
    this.preparePublicLandingPage();
    if (!this.publicExpiryEnabled) {
      // WARNING: Stamp existing shapes when enabling expiry so drawings without a timestamp can expire.
      const now = Date.now();
      this.drawing.transaction((store) => {
        separatePublicSiblingIndices(store);
        // WARNING: Materialize these SQLite rows before updating the table they came from.
        const records = [...store.values()];
        for (const record of records) {
          if (isShape(record) && !isPublicSignature(record.id)) {
            store.set(record.id, stampPublicShape(record, now));
          }
        }
      });
      this.ctx.storage.kv.put(PUBLIC_EXPIRY_ENABLED, true);
      this.ctx.storage.kv.put(PUBLIC_ORDER_NORMALIZED, true);
      this.publicExpiryEnabled = true;
    }
    if ((await this.ctx.storage.getAlarm()) === null) {
      const next = (Math.floor(Date.now() / PUBLIC_SWEEP_MS) + 1) * PUBLIC_SWEEP_MS;
      await this.ctx.storage.setAlarm(next);
    }
  }

  override async alarm(): Promise<void> {
    if (!this.publicExpiryEnabled) {
      await this.ctx.blockConcurrencyWhile(() =>
        this.privateSockets.recheckConnected(this.ctx.getWebSockets()),
      );
      return;
    }
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const { assetsByHash, live } = this.drawing.transaction((store) => {
        expirePublicShapes(store, now);
        return publicFileReferences(store.values(), PUBLIC_BOARD);
      }).result;
      const reclaimed = await this.files.reclaimUnused(
        PUBLIC_BOARD,
        live,
        now,
        PUBLIC_SWEEP_MS,
        (hash) => this.textUploads.has(hash) || this.texts.busy(hash),
      );
      this.drawing.transaction((store) => {
        for (const hash of reclaimed) {
          for (const id of assetsByHash.get(hash) ?? []) store.delete(id);
        }
      });
      await this.schedulePublicExpiry();
    });
  }

  async markRetired() {
    // WARNING: Persist the marker before acknowledging retirement so old passes cannot reopen an evicted room.
    this.retired = true;
    this.ctx.storage.kv.put(RETIRED, true);
    this.disconnectAll();
    this.drawingRoom = undefined;
    await this.ctx.storage.sync();
  }

  async wipeRetired(board: string): Promise<void> {
    if (!this.retired) throw new Error("Board must be retired before wiping");
    return this.destroy(board);
  }

  private async withDocumentGrant<T>(
    grant: BoardGrant,
    apply: () => T,
  ): Promise<"revoked" | Awaited<T>> {
    if (this.retired || this.destruction) return "revoked";
    const epoch = this.assistantGrants.generation;
    const board = await this.assistantGrants.authorize(grant);
    if (
      this.retired ||
      this.destruction ||
      board === null ||
      !this.assistantGrants.isCurrent(grant, epoch)
    )
      return "revoked";
    if (board.first_page_name !== null) this.initializeDrawing(board.first_page_name);
    return await apply();
  }

  /** The host revokes every assistant grant signed before this version. */
  revokeMcpGrants(board: string, version: number) {
    if (!this.assistantGrants.advance(version)) return;
    log("board.mcp_revoked", { board, version });
  }

  assistantGrantsChanged() {
    this.assistantGrants.invalidate();
  }

  /** Revokes existing hosted grants and returns the minimum grant version. */
  endAssistants(board: string) {
    this.assistantGrantsChanged();
    const version = this.assistantGrants.version() + 1;
    this.revokeMcpGrants(board, version);
    return version;
  }

  async proposeGizmo(grant: BoardGrant, requester: string, url: string) {
    const identity = await sha256Hex(new TextEncoder().encode(requester).buffer);
    return this.withDocumentGrant(grant, () => {
      if (grant.access !== "write" || grant.board === PUBLIC_BOARD || grant.board.includes("/"))
        return gizmoProblem(403, "A shared board with edit access is required.");
      const result = this.gizmoRequests.submit(
        { sub: "mcp:" + identity, name: "MCP assistant" },
        url,
        () => this.broadcastGizmo("gizmos-changed"),
      );
      return "error" in result ? result : { id: result.id, status: result.status };
    });
  }

  readDocument(
    grant: BoardGrant,
    request: { runId?: string; scope: DocumentScope },
  ): Promise<"revoked" | DocumentSnapshot> {
    return this.withDocumentGrant(grant, () => this.document.read(request.scope, request.runId));
  }

  readBoardUsers(grant: BoardGrant) {
    return this.withDocumentGrant(grant, () =>
      activeBoardUsers(
        this.drawingRoom?.room.getSessions() ?? [],
        this.sockets,
        this.privateSockets,
      ),
    );
  }

  placeAssistantImage(
    grant: BoardGrant,
    account: string,
    body: ArrayBuffer,
    placement: ImagePlacement,
  ) {
    return this.withDocumentGrant(grant, () => {
      if (grant.access !== "write") return "read-only";
      return this.trackUpload(
        storeAndPlaceImage(
          this.files,
          this.document,
          grant.board,
          account,
          body,
          placement,
          (place) => this.withDocumentGrant(grant, place),
        ),
      );
    });
  }

  boardComments(grant: BoardGrant, actor: CommentActor, request: CommentRequest) {
    return this.assistantGrants.comments(grant, actor, request, (run) =>
      this.withDocumentGrant(grant, () => run(this.document.hasPage)),
    );
  }

  commitDocument(
    grant: BoardGrant,
    diff: DocumentDiff,
  ): Promise<"read-only" | "revoked" | CommitOutcome> {
    return this.withDocumentGrant(grant, () => {
      if (grant.access !== "write") return "read-only";
      const outcome = this.document.commit(diff);
      log("board.document_commit", {
        board: grant.board,
        outcome: outcome.kind,
        people: this.room.getNumActiveSessions(),
        puts: diff.puts.length,
        removes: diff.removes.length,
      });
      return outcome;
    });
  }

  private disconnectAll() {
    this.assistantGrantsChanged();
    const room = this.drawingRoom?.room;
    if (room !== undefined) {
      closeRoomSessions(room, TLSyncErrorCloseEventReason.NOT_FOUND);
      room.close();
    }
    for (const connection of this.sockets.values()) clearTimeout(connection.connectTimer);
    this.sockets.clear();
  }

  async destroy(board: string): Promise<void> {
    this.destruction ??= this.clearBoard(board).finally(() => {
      this.destruction = undefined;
    });
    return this.destruction;
  }

  private async clearBoard(board: string) {
    this.disconnectAll();
    // WARNING: Keep the document intact so deletion can be retried after a file storage error.
    let files: number;
    try {
      await Promise.allSettled(this.pendingUploads);
      files = await this.files.wipe(board);
    } catch (error) {
      this.open();
      throw error;
    }
    const cleared = this.ctx.storage.deleteAll();
    if (this.retired) this.ctx.storage.kv.put(RETIRED, true);
    await cleared;
    this.open();
    log("board.deleted", { board, files });
  }
}
