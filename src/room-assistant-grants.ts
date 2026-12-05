import type { CommentActor, CommentRequest, CommentResponse } from "./comment-store";
import type { BoardGrant } from "./room-contract";

import { BoardComments, standaloneCommentPeople } from "./comment-store";
import { AssistantGrants } from "./standalone/assistant-grants";

export class RoomAssistantGrants {
  private epoch = 0;

  constructor(
    private readonly sql: SqlStorage,
    private readonly db: D1Database | undefined,
    private readonly deployment: string | undefined,
  ) {}

  open() {
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS mcp_grant (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)",
    );
  }

  async authorize(grant: BoardGrant) {
    if (grant.standalone) {
      const { epoch } = this;
      if (!this.db) return null;
      const board = await new AssistantGrants(this.db, this.deployment).admittedBoard(grant);
      return this.epoch === epoch ? board : null;
    }
    if (grant.role !== "manager" && grant.role !== "owner") return null;
    const current = this.version();
    if (grant.grant < current) return null;
    if (grant.grant > current) this.advance(grant.grant);
    return { first_page_name: null };
  }

  get generation() {
    return this.epoch;
  }

  isCurrent(grant: BoardGrant, epoch: number) {
    return grant.standalone ? epoch === this.epoch : grant.grant >= this.version();
  }

  async comments(
    grant: BoardGrant,
    actor: CommentActor,
    request: CommentRequest,
    authorized: (
      run: (pageExists: (pageId: string) => boolean) => CommentResponse | "read-only" | "revoked",
    ) => Promise<CommentResponse | "read-only" | "revoked">,
  ) {
    const { epoch } = this;
    const writes = request.kind === "create" || request.kind === "reply";
    const needsRoster =
      request.kind === "people" ||
      (writes && grant.access === "write" && request.mentionIds?.length);
    const people =
      needsRoster && grant.standalone && this.db
        ? await standaloneCommentPeople(this.db, this.deployment ?? "", grant.board)
        : [];
    return authorized((pageExists) => {
      if (!this.isCurrent(grant, epoch)) return "revoked";
      if (writes && grant.access !== "write") return "read-only";
      return new BoardComments(this.sql).run(actor, request, people, pageExists);
    });
  }

  version() {
    return (
      this.sql.exec<{ version: number }>("SELECT version FROM mcp_grant WHERE id = 1").toArray()[0]
        ?.version ?? 0
    );
  }

  advance(version: number) {
    if (version <= this.version()) return false;
    this.sql.exec(
      "INSERT INTO mcp_grant (id, version) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version",
      version,
    );
    return true;
  }

  invalidate() {
    this.epoch++;
  }
}
