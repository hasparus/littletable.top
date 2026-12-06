import type { TLSyncStorage } from "@tldraw/sync-core";

import {
  isPageId,
  type TLAsset,
  type TLAssetId,
  type TLPageId,
  type TLRecord,
} from "@tldraw/tlschema";

import type { CommitOutcome, DocumentDiff, DocumentScope, DocumentSnapshot } from "./room-contract";

import { boardSchema } from "./board-schema";
import { findableOf, type SearchList } from "./search-list";

// The board's document as another Worker may use it: read a consistent
// snapshot with the document clock, and later commit a diff computed from
// it, which the room accepts only if nothing that diff relied on has
// changed since. The room knows nothing about why the diff exists (ops,
// measuring and MCP live in the other Worker); it keeps the document whole
// and remembers, per run, which shapes that run made.

const RUN_DAYS = 7;
const schema = boardSchema;

const referencesOf = (record: TLRecord): string[] => {
  if (record.typeName === "shape") return [record.parentId];
  if (record.typeName === "binding") return [record.fromId, record.toId];
  return [];
};

export class RoomDocument {
  constructor(
    private readonly sql: SqlStorage,
    private readonly storage: () => TLSyncStorage<TLRecord>,
  ) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS mcp_runs (run_id TEXT NOT NULL, seq INTEGER NOT NULL, shape TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (run_id, seq))",
    );
  }

  private createdIn(runId: string | undefined): string[] {
    if (runId === undefined) return [];
    return this.sql
      .exec("SELECT shape FROM mcp_runs WHERE run_id = ? ORDER BY seq", runId)
      .toArray()
      .map((row) => row.shape as string);
  }

  private remember(runId: string, created: string[], now: number) {
    const [row] = this.sql
      .exec("SELECT COALESCE(MAX(seq), -1) AS last FROM mcp_runs WHERE run_id = ?", runId)
      .toArray();
    let seq = (row!.last as number) + 1;
    for (const shape of created) {
      this.sql.exec(
        "INSERT INTO mcp_runs (run_id, seq, shape, at) VALUES (?, ?, ?, ?)",
        runId,
        seq++,
        shape,
        now,
      );
    }
    this.sql.exec("DELETE FROM mcp_runs WHERE at < ?", now - RUN_DAYS * 86_400_000);
  }

  hasPage = (pageId: string) =>
    this.storage().transaction((store) => store.get(pageId)?.typeName === "page").result;

  read(scope: DocumentScope, runId?: string): DocumentSnapshot {
    const { clock, records } = this.storage().transaction((txn) => ({
      clock: txn.getClock(),
      records: [...txn.values()],
    })).result;
    return {
      clock,
      created: this.createdIn(runId),
      records: scope === "document" ? records : onPage(records, scope.page),
    };
  }

  /** Lists what search can find in the document, for a browser that has not opened it. */
  searchList() {
    return searchListOf(this.read("document").records);
  }

  commit(diff: DocumentDiff, now = Date.now()): CommitOutcome {
    for (const record of diff.puts) {
      const type = (schema.types as Record<string, { validate: (r: unknown) => unknown }>)[
        record.typeName
      ];
      try {
        if (type === undefined) throw new Error(`no record type ${record.typeName}`);
        type.validate(record);
      } catch (error) {
        return { kind: "invalid", message: `${record.id}: ${(error as Error).message}` };
      }
    }
    // NOTE: one synchronous transaction: the checks and the writes see the
    // same document, and the room sends the writes to browsers as one patch.
    const outcome = this.storage().transaction((txn): CommitOutcome => {
      // NOTE: sync-core stamps each record with the clock of its last
      // change and keeps tombstones, so this is a per-record check: undefined
      // means nothing changed; wipeAll, that the history no longer reaches
      // back to the snapshot.
      const changes = txn.getChangesSince(diff.since);
      if (changes?.wipeAll === true) return { kind: "conflict", records: [], why: "stale" };
      const touched = new Set(
        changes === undefined ? [] : [...Object.keys(changes.diff.puts), ...changes.diff.deletes],
      );
      const changed = diff.unchanged.filter((id) => touched.has(id));
      if (changed.length > 0) return { kind: "conflict", records: changed, why: "changed" };
      const existing = diff.absent.filter((id) => txn.get(id) !== undefined);
      if (existing.length > 0) return { kind: "conflict", records: existing, why: "exists" };
      if (diff.removes.length > 0) {
        // A record someone added meanwhile may point at what this diff
        // removes (an arrow bound to it, a shape dropped into it).
        const gone = new Set(diff.removes);
        const written = new Set(diff.puts.map((record) => record.id));
        const orphans = new Set<string>();
        for (const record of txn.values()) {
          if (gone.has(record.id) || written.has(record.id)) continue;
          for (const id of referencesOf(record)) if (gone.has(id)) orphans.add(record.id);
        }
        if (orphans.size > 0) return { kind: "conflict", records: [...orphans], why: "referenced" };
      }
      for (const record of diff.puts) txn.set(record.id, record);
      for (const id of diff.removes) txn.delete(id);
      return { clock: txn.getClock(), kind: "committed" };
    }).result;
    if (outcome.kind === "committed" && diff.run !== undefined && diff.run.created.length > 0) {
      this.remember(diff.run.id, diff.run.created, now);
    }
    return outcome;
  }
}

function pagesOf(records: readonly TLRecord[]) {
  const parents = new Map<string, string>();
  for (const record of records) {
    if (record.typeName === "shape") parents.set(record.id, record.parentId);
  }
  const pages = new Map<string, TLPageId>();
  for (const id of parents.keys()) {
    let parent = parents.get(id);
    for (let depth = 0; parent !== undefined && depth < 1000; depth++) {
      if (isPageId(parent)) {
        pages.set(id, parent);
        break;
      }
      parent = parents.get(parent);
    }
  }
  return pages;
}

// A page's own records: every page (for their names and order), the
// page's shapes at any depth, and the bindings between them.
function onPage(records: TLRecord[], pageId: string): TLRecord[] {
  const pages = pagesOf(records);
  return records.filter(
    (record) =>
      record.typeName === "page" ||
      record.typeName === "document" ||
      (record.typeName === "shape" && pages.get(record.id) === pageId) ||
      (record.typeName === "binding" && pages.get(record.fromId) === pageId),
  );
}

/** Lists what search can find in a document, from its records alone. */
export function searchListOf(records: readonly TLRecord[]) {
  const pages = pagesOf(records);
  const assets = new Map<TLAssetId, TLAsset>();
  const list: SearchList = { entries: [], pages: [] };
  for (const record of records) {
    if (record.typeName === "asset") assets.set(record.id, record);
    if (record.typeName === "page") {
      list.pages.push({ id: record.id, index: record.index, name: record.name });
    }
  }
  for (const record of records) {
    const page = pages.get(record.id);
    if (record.typeName !== "shape" || page === undefined) continue;
    const found = findableOf(record, page, (id) => assets.get(id));
    if ((found.text ?? found.place ?? found.image) !== undefined) list.entries.push(found);
  }
  return list;
}
