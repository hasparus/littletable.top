import { CHAT_HISTORY_LENGTH, type ChatMessage } from "./chat";
import { pingSpot } from "./ping";

type ChatRow = Omit<ChatMessage, "diceNames" | "diceTotal" | "ping"> & {
  dice_names: string | null;
  dice_total: number | null;
  ping: string | null;
};

function chatMessage({ dice_names, dice_total, ping, ...message }: ChatRow) {
  const entry: ChatMessage = message;
  if (dice_names !== null) entry.diceNames = dice_names;
  if (dice_total !== null) entry.diceTotal = dice_total;
  if (ping !== null) entry.ping = pingSpot.validate(JSON.parse(ping));
  return entry;
}

function trimHistory(sql: SqlStorage) {
  sql.exec(
    "DELETE FROM chat WHERE id <= (SELECT id FROM chat ORDER BY id DESC LIMIT 1 OFFSET ?)",
    CHAT_HISTORY_LENGTH,
  );
}

const hasColumn = (sql: SqlStorage, column: string) =>
  sql.exec("SELECT name FROM pragma_table_info('chat') WHERE name = ?", column).toArray().length >
  0;

export function openChat(sql: SqlStorage) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, sub TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL)",
  );
  if (!hasColumn(sql, "dice_total")) {
    sql.exec("ALTER TABLE chat ADD COLUMN dice_total REAL");
    sql.exec(
      "INSERT INTO chat (at, sub, name, text, dice_total) SELECT at, sub, name, expression, json_extract(outcome, '$.total') FROM rolls WHERE chat = 1 AND expression IS NOT NULL AND outcome IS NOT NULL ORDER BY id",
    );
    trimHistory(sql);
  }
  if (!hasColumn(sql, "ping")) sql.exec("ALTER TABLE chat ADD COLUMN ping TEXT");
  if (!hasColumn(sql, "dice_names")) sql.exec("ALTER TABLE chat ADD COLUMN dice_names TEXT");
}

export function recentChat(sql: SqlStorage) {
  return sql
    .exec<ChatRow>(
      "SELECT id, at, sub, name, text, dice_names, dice_total, ping FROM chat ORDER BY id",
    )
    .toArray()
    .map(chatMessage);
}

export function appendChat(sql: SqlStorage, entry: Omit<ChatMessage, "id">) {
  const row = sql
    .exec<ChatRow>(
      "INSERT INTO chat (at, sub, name, text, dice_names, dice_total, ping) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id, at, sub, name, text, dice_names, dice_total, ping",
      entry.at,
      entry.sub,
      entry.name,
      entry.text,
      entry.diceNames ?? null,
      entry.diceTotal ?? null,
      entry.ping === undefined ? null : JSON.stringify(entry.ping),
    )
    .one();
  trimHistory(sql);
  return chatMessage(row);
}
