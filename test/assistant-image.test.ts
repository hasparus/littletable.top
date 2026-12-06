import { PageRecordType } from "@tldraw/tlschema";
import { getIndexAbove } from "@tldraw/utils";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import type { Env } from "../src";
import type { FileLedger } from "../src/file-store";
import type { RoomMcpCalls } from "../src/mcp/room";

import { fileKey, sha256Hex } from "../src/file-store";
import { until } from "./support";

const png = () =>
  Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lZkAAAAASUVORK5CYII=",
    ),
    (byte) => byte.charCodeAt(0),
  ).buffer;

it("returns the quota for a failed image placement and preserves a previously placed upload", async () => {
  const board = "assistant-image-rollback";
  const grant = { access: "write", board, grant: 0, role: "owner", title: null } as const;
  const { BoardRoom, Files } = env as unknown as Env;
  const room = BoardRoom.get(BoardRoom.idFromName(board));
  const mcp = room as unknown as RoomMcpCalls;
  const initial = await mcp.readDocument(grant, { scope: "document" });
  if (initial === "revoked") throw new Error("Unexpected revocation");
  const pageId = initial.records.find((record) => record.typeName === "page")!.id;
  const body = png();
  const key = fileKey(board, await sha256Hex(body));
  const placement = { h: 1, height: 1, name: "Map", pageId, w: 1, width: 1, x: 0, y: 0 };
  const count = () =>
    runInDurableObject(
      room,
      (_instance, { storage }) =>
        storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM files").one().n,
    );

  expect(
    await mcp.placeAssistantImage(grant, "u:1", body, {
      ...placement,
      pageId: PageRecordType.createId("missing"),
    }),
  ).toEqual({ kind: "refused", reason: "page-missing" });
  expect(await mcp.placeAssistantImage(grant, "u:1", body, { ...placement, w: 0 })).toEqual({
    kind: "refused",
    reason: "invalid",
  });
  expect(await count()).toBe(0);
  expect(await Files.head(key)).toBeNull();

  const [placed, refused] = await Promise.all([
    mcp.placeAssistantImage(grant, "u:1", body, placement),
    mcp.placeAssistantImage(grant, "u:1", body, { ...placement, w: 0 }),
  ]);
  expect(placed).toMatchObject({ kind: "placed" });
  expect(refused).toEqual({ kind: "refused", reason: "invalid" });
  expect(await count()).toBe(1);
  expect(await Files.head(key)).not.toBeNull();
});

it("commits a board edit while an assistant upload is still pending", async () => {
  const board = "assistant-image-unlocked";
  const grant = { access: "write", board, grant: 0, role: "owner", title: null } as const;
  const { BoardRoom } = env as unknown as Env;
  const room = BoardRoom.get(BoardRoom.idFromName(board));
  const mcp = room as unknown as RoomMcpCalls;
  const initial = await mcp.readDocument(grant, { scope: "document" });
  if (initial === "revoked") throw new Error("Unexpected revocation");
  const pageId = initial.records.find((record) => record.typeName === "page")!.id;
  let uploadStarted = false;
  let resumeUpload = false;
  await runInDurableObject(room, (instance) => {
    const { files } = instance as unknown as { files: FileLedger };
    const store = files.store.bind(files);
    vi.spyOn(files, "store").mockImplementationOnce(async (...args) => {
      uploadStarted = true;
      await until(() => resumeUpload);
      return store(...args);
    });
  });
  const placement = { h: 1, height: 1, name: "Map", pageId, w: 1, width: 1, x: 0, y: 0 };
  const placing = mcp.placeAssistantImage(grant, "u:1", png(), placement);
  try {
    await until(() => uploadStarted);
    const added = PageRecordType.create({
      id: PageRecordType.createId("during-upload"),
      index: getIndexAbove(null),
      name: "During upload",
    });
    const edit = await mcp.commitDocument(grant, {
      absent: [added.id],
      puts: [added],
      removes: [],
      since: initial.clock,
      unchanged: [],
    });
    expect(edit).toMatchObject({ kind: "committed" });
  } finally {
    resumeUpload = true;
  }
  expect(await placing).toMatchObject({ kind: "placed" });
});
