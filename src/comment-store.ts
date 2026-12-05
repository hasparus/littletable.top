import { z } from "zod";

export type CommentPerson = { id: string; name: string };
export type CommentActor = { account: string };
type Point = { x: number; y: number };

type MessageInput = {
  mentionIds?: string[];
  requestId?: string;
  text: string;
};

export type CommentRequest =
  | { kind: "people" }
  | { afterId?: number; kind: "threads"; pageId?: string }
  | { afterId?: number; kind: "replies"; threadId: number }
  | (MessageInput & { at?: Point; kind: "create"; pageId: string })
  | (MessageInput & { kind: "reply"; threadId: number });

type Comment = {
  author: CommentPerson;
  createdAt: number;
  id: number;
  mentions: CommentPerson[];
  source: "assistant";
  text: string;
};

type Thread = {
  at: Point | null;
  comment: Comment;
  id: number;
  pageId: string;
};

export type CommentResponse =
  | { error: string }
  | { people: CommentPerson[] }
  | { nextAfterId: number | null; threads: (Thread & { replyCount: number })[] }
  | { nextAfterId: number | null; replies: Comment[]; thread: Thread }
  | { thread: Thread }
  | { reply: Comment; threadId: number };

type Row = {
  author_id: string;
  author_name: string;
  created_at: number;
  id: number;
  mentions: string;
  page_id: string | null;
  text: string;
  thread_id: number | null;
  x: number | null;
  y: number | null;
};

const LIMIT = 20;

const storedMentions = z.array(z.object({ id: z.string(), name: z.string() }));

const comment = (row: Row) =>
  ({
    author: { id: row.author_id, name: row.author_name },
    createdAt: row.created_at,
    id: row.id,
    mentions: storedMentions.parse(JSON.parse(row.mentions)),
    source: "assistant",
    text: row.text,
  }) satisfies Comment;

const thread = (row: Row) =>
  ({
    at: row.x === null || row.y === null ? null : { x: row.x, y: row.y },
    comment: comment(row),
    id: row.id,
    pageId: row.page_id!,
  }) satisfies Thread;

const next = (rows: Row[]) => (rows.length > LIMIT ? rows[LIMIT - 1]!.id : null);

export class BoardComments {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS board_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER,
      page_id TEXT,
      x REAL,
      y REAL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      text TEXT NOT NULL,
      mentions TEXT NOT NULL,
      request_id TEXT,
      UNIQUE (author_id, request_id)
    )`);
    sql.exec("CREATE INDEX IF NOT EXISTS board_comments_thread ON board_comments (thread_id, id)");
    sql.exec(
      "CREATE INDEX IF NOT EXISTS board_comments_page ON board_comments (page_id, id) WHERE thread_id IS NULL",
    );
  }

  run(
    actor: CommentActor,
    request: CommentRequest,
    people: CommentPerson[],
    pageExists: (id: string) => boolean,
  ) {
    switch (request.kind) {
      case "people":
        return { people };
      case "threads":
        return this.threads(request.pageId, request.afterId ?? 0);
      case "replies":
        return this.replies(request.threadId, request.afterId ?? 0);
      case "create":
      case "reply":
        return this.write(actor, request, people, pageExists);
    }
  }

  private threads(pageId: string | undefined, afterId: number) {
    const columns = `root.*, (SELECT COUNT(*) FROM board_comments reply WHERE reply.thread_id = root.id) AS reply_count`;
    const base = `SELECT ${columns} FROM board_comments root WHERE root.thread_id IS NULL AND root.id > ?`;
    const order = " ORDER BY root.id LIMIT ?";
    const rows = this.sql
      .exec<Row & { reply_count: number }>(
        base + (pageId === undefined ? "" : " AND root.page_id = ?") + order,
        ...(pageId === undefined ? [afterId, LIMIT + 1] : [afterId, pageId, LIMIT + 1]),
      )
      .toArray();
    return {
      nextAfterId: next(rows),
      threads: rows.slice(0, LIMIT).map((row) => ({ ...thread(row), replyCount: row.reply_count })),
    };
  }

  private root(id: number) {
    return this.sql
      .exec<Row>("SELECT * FROM board_comments WHERE id = ? AND thread_id IS NULL", id)
      .toArray()[0];
  }

  private replies(threadId: number, afterId: number) {
    const root = this.root(threadId);
    if (root === undefined) return { error: "This board has no comment thread with that id." };
    const rows = this.sql
      .exec<Row>(
        "SELECT * FROM board_comments WHERE thread_id = ? AND id > ? ORDER BY id LIMIT ?",
        threadId,
        afterId,
        LIMIT + 1,
      )
      .toArray();
    return {
      nextAfterId: next(rows),
      replies: rows.slice(0, LIMIT).map(comment),
      thread: thread(root),
    };
  }

  private write(
    actor: CommentActor,
    request: Extract<CommentRequest, { kind: "create" | "reply" }>,
    people: CommentPerson[],
    pageExists: (id: string) => boolean,
  ) {
    const threadId = request.kind === "reply" ? request.threadId : null;
    const pageId = request.kind === "create" ? request.pageId : null;
    const at = request.kind === "create" ? request.at : undefined;
    const x = at?.x ?? null;
    const y = at?.y ?? null;
    const mentionIds = [...new Set(request.mentionIds)];
    const result = (row: Row) =>
      threadId === null ? { thread: thread(row) } : { reply: comment(row), threadId };

    const existing =
      request.requestId === undefined
        ? undefined
        : this.sql
            .exec<Row>(
              "SELECT * FROM board_comments WHERE author_id = ? AND request_id = ?",
              actor.account,
              request.requestId,
            )
            .toArray()[0];
    if (existing !== undefined) {
      const previousMentions = comment(existing).mentions.map(({ id }) => id);
      const same =
        existing.thread_id === threadId &&
        existing.page_id === pageId &&
        existing.x === x &&
        existing.y === y &&
        existing.text === request.text &&
        JSON.stringify(previousMentions) === JSON.stringify(mentionIds);
      return same
        ? result(existing)
        : { error: "This requestId was already used for a different comment." };
    }

    if (pageId !== null && !pageExists(pageId)) return { error: "This board has no such page." };
    if (threadId !== null && this.root(threadId) === undefined) {
      return { error: "This board has no comment thread with that id." };
    }
    const roster = new Map(people.map((person) => [person.id, person]));
    const mentions: CommentPerson[] = [];
    for (const id of mentionIds) {
      const person = roster.get(id);
      if (person === undefined) return { error: "A mention target is unavailable on this board." };
      mentions.push(person);
    }
    return result(
      this.sql
        .exec<Row>(
          `INSERT INTO board_comments
          (thread_id, page_id, x, y, author_id, author_name, created_at, text, mentions, request_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
          threadId,
          pageId,
          x,
          y,
          actor.account,
          roster.get(actor.account)?.name ?? "Assistant",
          Date.now(),
          request.text,
          JSON.stringify(mentions),
          request.requestId ?? null,
        )
        .one(),
    );
  }
}

/** The owner and members who joined on the board's current link, including when nobody is online. */
export async function standaloneCommentPeople(db: D1Database, deployment: string, board: string) {
  const { results } = await db
    .prepare(`SELECT id, name FROM (
      SELECT a.id, a.name, 0 AS priority, 0 AS visited_at
      FROM boards b JOIN accounts a ON a.id = b.owner_id
      WHERE b.id = ?1 AND b.deployment = ?2
      UNION ALL
      SELECT a.id, a.name, 1 AS priority, v.visited_at
      FROM boards b JOIN visits v ON v.board_id = b.id JOIN accounts a ON a.id = v.account_id
      WHERE b.id = ?1 AND b.deployment = ?2 AND v.share_code = b.share_code AND a.id != b.owner_id
    ) ORDER BY priority, visited_at DESC, id LIMIT 200`)
    .bind(board, deployment)
    .all<CommentPerson>();
  return results;
}
