import type { Identity } from "./provider";

import { MAX_BOARDS_PER_ACCOUNT, MAX_BOARDS_PER_HOUR, MAX_GRANTED_BOARDS } from "../limits";

/** Stores the copied avatar’s SHA-256 alongside its original provider URL. */
export type Account = {
  avatar: string | null;
  avatarUrl: string | null;
  id: string;
  username: string | null;
};

export type Board = {
  createdAt: number;
  firstPageName: string | null;
  hasThumbnail: boolean;
  id: string;
  linkVersion: number;
  ownerId: string;
  shareCode: string;
  title: string;
};

export type Session = { account: Account; csrf: string; providerSession: string | null };

export type Listed = {
  createdAt: number;
  hasThumbnail?: true;
  id: string;
  shareCode: string;
  title: string;
};
export type PendingDeletion = Pick<Listed, "id" | "title">;

/** A visit’s share code is null after the owner resets the link that was used. */
export type Visited = {
  hasThumbnail?: true;
  id: string;
  shareCode: string | null;
  title: string;
  visitedAt: number;
};

type BoardLists = { owned: Listed[]; pendingDeletions?: PendingDeletion[]; visited: Visited[] };

type BoardRow = {
  created_at: number;
  first_page_name: string | null;
  has_thumbnail: number;
  id: string;
  link_version: number;
  owner_id: string;
  share_code: string;
  title: string;
};

const board = (row: BoardRow): Board => ({
  createdAt: row.created_at,
  firstPageName: row.first_page_name,
  hasThumbnail: row.has_thumbnail === 1,
  id: row.id,
  linkVersion: row.link_version,
  ownerId: row.owner_id,
  shareCode: row.share_code,
  title: row.title,
});

export type BoardPerson = {
  avatar: string | null;
  id: string;
  role: "manager" | "write";
  username: string | null;
};

export async function activeSessionExpiry(db: D1Database | undefined, hash: string | undefined) {
  if (db === undefined || hash === undefined) return null;
  const found = await db
    .prepare("SELECT expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hash, Math.floor(Date.now() / 1000))
    .first<{ expires_at: number }>();
  return found === null ? null : found.expires_at * 1000;
}

export async function hasActiveSession(db: D1Database | undefined, hash: string | undefined) {
  return (await activeSessionExpiry(db, hash)) !== null;
}

export class Store {
  constructor(
    private readonly db: D1Database,
    private readonly deployment = "",
  ) {}

  async avatarOf(id: string): Promise<{ avatar: string | null; avatarUrl: string | null }> {
    const row = await this.db
      .prepare("SELECT avatar_url, avatar_hash FROM accounts WHERE id = ?")
      .bind(id)
      .first<{ avatar_hash: string | null; avatar_url: string | null }>();
    return { avatar: row?.avatar_hash ?? null, avatarUrl: row?.avatar_url ?? null };
  }

  async signIn(identity: Identity, avatar: string | null, now: number) {
    const account = await this.db
      .prepare(
        `INSERT INTO accounts (id, name, avatar_url, avatar_hash, created_at, signed_in_at)
         VALUES (?1, '', ?2, ?3, ?4, ?4)
         ON CONFLICT (id) DO UPDATE SET avatar_url = ?2, avatar_hash = ?3, signed_in_at = ?4
         RETURNING username`,
      )
      .bind(identity.subject, identity.avatarUrl, avatar, now)
      .first<{ username: string | null }>();
    return account!;
  }

  async setUsername(id: string, username: string) {
    await this.db.prepare("UPDATE accounts SET username = ? WHERE id = ?").bind(username, id).run();
  }

  async usernames(ids: string[]) {
    const { results } = await this.db
      .prepare("SELECT id, username FROM accounts WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(ids))
      .all<{ id: string; username: string | null }>();
    return new Map(results.map(({ id, username }) => [id, username]));
  }

  async openSession(input: {
    accountId: string;
    csrf: string;
    expiresAt: number;
    now: number;
    providerSession: string | null;
    tokenHash: string;
  }): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO sessions (token_hash, account_id, provider_session, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(
        input.tokenHash,
        input.accountId,
        input.providerSession,
        input.csrf,
        input.now,
        input.expiresAt,
      )
      .run();
  }

  async session(tokenHash: string, now: number): Promise<Session | null> {
    const row = await this.db
      .prepare(
        `SELECT a.id, a.username, a.avatar_url, a.avatar_hash, s.csrf, s.provider_session FROM sessions s
         JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .bind(tokenHash, now)
      .first<{
        avatar_hash: string | null;
        avatar_url: string | null;
        csrf: string;
        id: string;
        provider_session: string | null;
        username: string | null;
      }>();
    if (row === null) return null;
    return {
      account: {
        avatar: row.avatar_hash,
        avatarUrl: row.avatar_url,
        id: row.id,
        username: row.username,
      },
      csrf: row.csrf,
      providerSession: row.provider_session,
    };
  }

  async closeSession(tokenHash: string): Promise<void> {
    await this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
  }

  async createBoard(
    input: Omit<Board, "hasThumbnail" | "linkVersion">,
    assistantClient: string | null = null,
  ) {
    // WARNING: The count and insert have to share a transaction with the creation-history trigger.
    const eligibility = `CASE
      WHEN (SELECT count(*) FROM boards WHERE owner_id = ?1 AND deployment = ?2) >= ?4
        THEN 'too-many-boards'
      WHEN (SELECT count(*) FROM board_creations
        WHERE owner_id = ?1 AND deployment = ?2 AND created_at > ?3 - 3600) >= ?5
        THEN 'too-many-requests'
      WHEN ?6 IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM assistant_clients WHERE account_id = ?1 AND client_id = ?6
      ) THEN 'account-required'
      WHEN ?6 IS NOT NULL AND (
        SELECT count(*) FROM assistant_grants g JOIN boards b ON b.id = g.board_id
        LEFT JOIN visits v ON v.board_id = b.id AND v.account_id = ?1
        WHERE g.account_id = ?1 AND g.client_id = ?6 AND g.access != 'off' AND b.deployment = ?2
          AND (b.owner_id = ?1 OR (v.role = 'manager' AND v.share_code = b.share_code))
      ) >= ?7 THEN 'assistant-board-limit'
    END`;
    const scope = [
      input.ownerId,
      this.deployment,
      input.createdAt,
      MAX_BOARDS_PER_ACCOUNT,
      MAX_BOARDS_PER_HOUR,
      assistantClient,
      MAX_GRANTED_BOARDS,
    ] as const;
    const results = await this.db.batch<{
      error?:
        | "too-many-boards"
        | "too-many-requests"
        | "account-required"
        | "assistant-board-limit";
    }>([
      this.db
        .prepare(
          `INSERT INTO boards (owner_id, deployment, created_at, id, title, share_code, first_page_name)
         SELECT ?1, ?2, ?3, ?8, ?9, ?10, ?11 WHERE (${eligibility}) IS NULL`,
        )
        .bind(...scope, input.id, input.title, input.shareCode, input.firstPageName),
      // WARNING: Keep the board insert and assistant grant in the same batch.
      ...(assistantClient === null
        ? []
        : [
            this.db
              .prepare(
                `INSERT INTO assistant_grants (account_id, client_id, board_id, access, revision)
                 SELECT ?1, ?2, ?3, 'write', 1 WHERE changes() = 1`,
              )
              .bind(input.ownerId, assistantClient, input.id),
          ]),
      this.db.prepare(`SELECT ${eligibility} AS error`).bind(...scope),
    ]);
    if (results[0]!.meta.changes > 0)
      return { board: { ...input, hasThumbnail: false, linkVersion: 0 } };
    return { error: results.at(-1)!.results[0]!.error! };
  }

  async byShareCode(shareCode: string): Promise<Board | null> {
    const row = await this.db
      .prepare("SELECT * FROM boards WHERE share_code = ? AND deployment = ?")
      .bind(shareCode, this.deployment)
      .first<BoardRow>();
    return row === null ? null : board(row);
  }

  async exists(id: string) {
    const row = await this.db
      .prepare("SELECT 1 FROM boards WHERE id = ? AND deployment = ?")
      .bind(id, this.deployment)
      .first();
    return row !== null;
  }

  async owned(id: string, ownerId: string): Promise<Board | null> {
    const row = await this.db
      .prepare("SELECT * FROM boards WHERE id = ? AND owner_id = ? AND deployment = ?")
      .bind(id, ownerId, this.deployment)
      .first<BoardRow>();
    return row === null ? null : board(row);
  }

  async rename(id: string, ownerId: string, title: string): Promise<Board | null> {
    const row = await this.db
      .prepare(
        "UPDATE boards SET title = ? WHERE id = ? AND owner_id = ? AND deployment = ? RETURNING *",
      )
      .bind(title, id, ownerId, this.deployment)
      .first<BoardRow>();
    return row === null ? null : board(row);
  }

  async resetLink(id: string, ownerId: string, shareCode: string): Promise<Board | null> {
    const row = await this.db
      .prepare(
        "UPDATE boards SET share_code = ?, link_version = link_version + 1 WHERE id = ? AND owner_id = ? AND deployment = ? RETURNING *",
      )
      .bind(shareCode, id, ownerId, this.deployment)
      .first<BoardRow>();
    return row === null ? null : board(row);
  }

  async beginDeletion(id: string, ownerId: string): Promise<boolean> {
    const ownerKey = [id, ownerId, this.deployment] as const;
    const results = await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO pending_board_deletions (id, owner_id, deployment, title, created_at)
           SELECT id, owner_id, deployment, title, created_at FROM boards
           WHERE id = ? AND owner_id = ? AND deployment = ?
           ON CONFLICT (id) DO NOTHING`,
        )
        .bind(...ownerKey),
      this.db
        .prepare(
          "SELECT 1 FROM pending_board_deletions WHERE id = ? AND owner_id = ? AND deployment = ?",
        )
        .bind(...ownerKey),
    ]);
    return results[1]!.results.length > 0;
  }

  async removeBoardForDeletion(id: string, ownerId: string) {
    await this.db
      .prepare("DELETE FROM boards WHERE id = ? AND owner_id = ? AND deployment = ?")
      .bind(id, ownerId, this.deployment)
      .run();
  }

  async finishDeletion(id: string, ownerId: string): Promise<void> {
    await this.db
      .prepare(
        "DELETE FROM pending_board_deletions WHERE id = ? AND owner_id = ? AND deployment = ?",
      )
      .bind(id, ownerId, this.deployment)
      .run();
  }

  async visit(accountId: string, visited: Board, now: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO visits (account_id, board_id, share_code, visited_at)
         SELECT ?1, id, ?3, ?4 FROM boards WHERE id = ?2 AND deployment = ?5
         ON CONFLICT (account_id, board_id) DO UPDATE SET share_code = ?3, visited_at = ?4`,
      )
      .bind(accountId, visited.id, visited.shareCode, now, this.deployment)
      .run();
  }

  /** Allows the owner and visitors who used the current share link to read the shared thumbnail. */
  async thumbnailAccess(id: string, accountId: string) {
    const row = await this.db
      .prepare(
        `SELECT b.link_version, b.has_thumbnail FROM boards b WHERE b.id = ?1 AND b.deployment = ?3
         AND (b.owner_id = ?2 OR EXISTS (
           SELECT 1 FROM visits v WHERE v.board_id = b.id AND v.account_id = ?2
             AND v.share_code = b.share_code
         ))`,
      )
      .bind(id, accountId, this.deployment)
      .first<{ has_thumbnail: number; link_version: number }>();
    return row === null ? null : { hasThumbnail: row.has_thumbnail === 1, link: row.link_version };
  }

  async markThumbnail(id: string, link: number): Promise<void> {
    await this.db
      .prepare(
        "UPDATE boards SET has_thumbnail = 1 WHERE id = ? AND link_version = ? AND has_thumbnail = 0 AND deployment = ?",
      )
      .bind(id, link, this.deployment)
      .run();
  }

  /** What an account that joined this board by link is on it; null if it never joined. */
  async roleOf(accountId: string, boardId: string) {
    const row = await this.db
      .prepare(
        `SELECT v.role FROM visits v JOIN boards b ON b.id = v.board_id
         WHERE v.account_id = ? AND v.board_id = ? AND b.deployment = ?`,
      )
      .bind(accountId, boardId, this.deployment)
      .first<{ role: "manager" | "write" }>();
    return row?.role ?? null;
  }

  /** The accounts that joined a board by link, newest visit first. */
  async people(boardId: string) {
    const { results } = await this.db
      .prepare(
        `SELECT a.id, a.username, a.avatar_hash, v.role FROM visits v
         JOIN accounts a ON a.id = v.account_id JOIN boards b ON b.id = v.board_id
         WHERE v.board_id = ? AND b.deployment = ? ORDER BY v.visited_at DESC LIMIT 200`,
      )
      .bind(boardId, this.deployment)
      .all<{
        avatar_hash: string | null;
        id: string;
        role: "manager" | "write";
        username: string | null;
      }>();
    return results.map(
      (row) =>
        ({
          avatar: row.avatar_hash,
          id: row.id,
          role: row.role,
          username: row.username,
        }) satisfies BoardPerson,
    );
  }

  /** Sets a joined account's role; false if that account never joined the board. */
  async setRole(boardId: string, accountId: string, role: "manager" | "write") {
    const result = await this.db
      .prepare(
        `UPDATE visits SET role = ?2 WHERE board_id = ?1 AND account_id = ?3
         AND EXISTS (SELECT 1 FROM boards WHERE id = ?1 AND deployment = ?4)`,
      )
      .bind(boardId, role, accountId, this.deployment)
      .run();
    return result.meta.changes > 0;
  }

  async list(accountId: string) {
    const [owned, visited, pending] = await this.db.batch<PendingDeletion>([
      this.db
        .prepare(
          "SELECT id, title, share_code, created_at, has_thumbnail FROM boards WHERE owner_id = ? AND deployment = ? ORDER BY created_at DESC",
        )
        .bind(accountId, this.deployment),
      this.db
        .prepare(
          `SELECT b.id, b.title, CASE WHEN v.share_code = b.share_code THEN b.share_code END AS share_code,
             v.visited_at, b.has_thumbnail FROM visits v JOIN boards b ON b.id = v.board_id
           WHERE v.account_id = ? AND b.deployment = ? AND b.owner_id != v.account_id ORDER BY v.visited_at DESC LIMIT 100`,
        )
        .bind(accountId, this.deployment),
      this.db
        .prepare(
          `SELECT p.id, p.title FROM pending_board_deletions p
           WHERE p.owner_id = ? AND p.deployment = ?
             AND NOT EXISTS (SELECT 1 FROM boards WHERE id = p.id)
           ORDER BY p.created_at DESC`,
        )
        .bind(accountId, this.deployment),
    ]);
    const list: BoardLists = {
      owned: (owned!.results as Record<string, unknown>[]).map((row) => ({
        createdAt: row.created_at as number,
        ...(row.has_thumbnail === 1 ? { hasThumbnail: true as const } : {}),
        id: row.id as string,
        shareCode: row.share_code as string,
        title: row.title as string,
      })),
      visited: (visited!.results as Record<string, unknown>[]).map((row) => ({
        ...(row.share_code !== null && row.has_thumbnail === 1
          ? { hasThumbnail: true as const }
          : {}),
        id: row.id as string,
        shareCode: row.share_code as string | null,
        title: row.title as string,
        visitedAt: row.visited_at as number,
      })),
    };
    if (pending!.results.length > 0) list.pendingDeletions = pending!.results;
    return list;
  }
}
