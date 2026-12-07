import { accountId, accountName } from "./account-name";
import { Store } from "./store";

/** Project stored account attribution onto the current public username. */
export async function accountHistory<Entry extends { name: string; sub: string }>(
  db: D1Database | undefined,
  entries: Entry[],
) {
  const attributed = entries.map((entry) => ({ entry, id: accountId(entry.sub) }));
  const ids = [...new Set(attributed.flatMap(({ id }) => (id === null ? [] : [id])))];
  if (ids.length === 0) return entries;
  const usernames = db === undefined ? undefined : await new Store(db).usernames(ids);
  return attributed.map(({ entry, id }) =>
    id === null
      ? entry
      : { ...entry, name: accountName({ id, username: usernames?.get(id) ?? null }) },
  );
}
