import type { TLSyncStorageTransaction } from "@tldraw/sync-core";
import type { TLPageId, TLRecord } from "@tldraw/tlschema";

import { isBinding, isShape } from "@tldraw/tlschema";

/** Move old pages and their drawings out of the synced document. */
export function archiveExtraPublicPages(
  store: TLSyncStorageTransaction<TLRecord>,
  sql: SqlStorage,
  landing: TLPageId,
) {
  const records = [...store.values()];
  const extraPages = records.filter(
    (record) => record.typeName === "page" && record.id !== landing,
  );
  if (extraPages.length === 0) return;

  const children = new Map<string, TLRecord[]>();
  for (const record of records) {
    if (!isShape(record)) continue;
    const siblings = children.get(record.parentId) ?? [];
    siblings.push(record);
    children.set(record.parentId, siblings);
  }

  const hidden = new Map<TLRecord["id"], TLRecord>();
  const pending = [...extraPages];
  for (const record of pending) {
    if (hidden.has(record.id)) continue;
    hidden.set(record.id, record);
    for (const child of children.get(record.id) ?? []) pending.push(child);
  }
  for (const record of records) {
    if (isBinding(record) && (hidden.has(record.fromId) || hidden.has(record.toId))) {
      hidden.set(record.id, record);
    }
  }

  sql.exec(
    "CREATE TABLE IF NOT EXISTS public_hidden_records (id TEXT PRIMARY KEY, record TEXT NOT NULL)",
  );
  for (const record of hidden.values()) {
    sql.exec(
      "INSERT OR REPLACE INTO public_hidden_records VALUES (?, ?)",
      record.id,
      JSON.stringify(record),
    );
    store.delete(record.id);
  }
}
