import { PhotonImage } from "@cf-wasm/photon/workerd";
import { DurableObjectSqliteSyncWrapper, SQLiteSyncStorage } from "@tldraw/sync-core";
import { TLDOCUMENT_ID, type TLRecord } from "@tldraw/tlschema";
import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";

import { thumbnailUrl } from "../src/board-thumbnail";
import { SHARE_ART, SHARE_ART_WINDOW } from "../src/share-art";
import { Browser, ORIGIN, standaloneEnv } from "./standalone-support";

function toPng(bytes: Uint8Array, width: number, height: number) {
  const image = new PhotonImage(bytes, width, height);
  try {
    return Uint8Array.from(image.get_bytes());
  } finally {
    image.free();
  }
}

function expectCardPixels(bytes: ArrayBuffer, background: number[]) {
  const composition = PhotonImage.new_from_byteslice(new Uint8Array(bytes));
  try {
    expect([composition.get_width(), composition.get_height()]).toEqual([1200, 630]);
    const pixels = composition.get_raw_pixels();
    const at = (x: number, y: number) => [
      ...pixels.slice((y * 1200 + x) * 4, (y * 1200 + x + 1) * 4),
    ];
    const { height, left, top, width } = SHARE_ART_WINDOW;
    const middle = top + height / 2;
    expect(at(0, 0)).toEqual([37, 34, 32, 255]);
    expect(at(1, 0)).toEqual(background);
    expect(at(left + width / 2, top)).toEqual(background);
    expect(at(left, middle)).toEqual([255, 0, 0, 255]);
    expect(at(left + width - 1, middle)).toEqual([255, 0, 0, 255]);
  } finally {
    composition.free();
  }
}

it("automatically composes a drawing for the current share link only", async () => {
  const owner = new Browser();
  const crawler = new Browser();
  await owner.signIn("Owner");
  const board = await owner.createBoard("A red map");
  const page = `/b/${board.shareCode}`;
  const card = `${page}/preview.png`;
  const artwork = new Uint8Array(1200 * 630 * 4);
  artwork.set([37, 34, 32, 255]);
  const template = toPng(artwork, 1200, 630);
  const transparent = [0, 0, 0, 0];
  const red = [255, 0, 0, 255];
  const drawing = toPng(new Uint8Array([...transparent, ...red, ...red, ...transparent]), 4, 1);
  const env = {
    ...standaloneEnv,
    ASSETS: {
      fetch(url: URL, init?: RequestInit) {
        if (url.pathname === SHARE_ART) {
          return Promise.resolve(new Response(template, { headers: { ETag: '"plain"' } }));
        }
        if (url.pathname === "/open-graph.png") {
          return Promise.resolve(
            new Response(init?.method === "HEAD" ? null : "Generic PNG", {
              headers: { "Content-Length": "11", "Content-Type": "image/png" },
            }),
          );
        }
        return standaloneEnv.ASSETS.fetch(url, init);
      },
    } as Fetcher,
  };

  expect(await (await crawler.fetch(page, {}, env)).text()).toContain(
    `property="og:image" content="${ORIGIN}/open-graph.png"`,
  );
  expect(await (await crawler.fetch(card, {}, env)).text()).toBe("Generic PNG");

  const upload = await owner.fetch(thumbnailUrl(board.id), {
    body: drawing,
    headers: {
      "Content-Type": "image/png",
      Origin: ORIGIN,
      "X-Board-Link": "0",
      "X-CSRF-Token": owner.csrf!,
    },
    method: "PUT",
  });
  expect(upload.status).toBe(204);
  expect((await crawler.fetch(thumbnailUrl(board.id))).status).toBe(404);
  expect(await (await crawler.fetch(page, {}, env)).text()).toContain(
    `property="og:image" content="${ORIGIN}${card}"`,
  );

  const image = await crawler.fetch(card, {}, env);
  expect(image.headers.get("Cache-Control")).toBe("no-store");
  expect(image.headers.get("Content-Type")).toBe("image/png");
  expectCardPixels(await image.arrayBuffer(), [247, 246, 243, 255]);

  // A color change produces a new card even when the thumbnail bytes and ETag are unchanged.
  const { BoardRoom: rooms } = standaloneEnv;
  const room = rooms.get(rooms.idFromName(board.id));
  await runInDurableObject(room, (_instance, state) => {
    const drawingStore = new SQLiteSyncStorage<TLRecord>({
      sql: new DurableObjectSqliteSyncWrapper(state.storage, { tablePrefix: "tldraw_" }),
    });
    drawingStore.transaction((store) => {
      const settings = store.get(TLDOCUMENT_ID);
      if (settings === undefined || settings.typeName !== "document") {
        throw new Error("Expected board settings");
      }
      store.set(TLDOCUMENT_ID, { ...settings, meta: { ...settings.meta, backgroundColor: "sky" } });
    });
  });
  const colored = await crawler.fetch(card, {}, env);
  const bytes = await colored.arrayBuffer();
  expectCardPixels(bytes, [230, 239, 249, 255]);

  expect(await (await crawler.fetch(card, {}, env)).arrayBuffer()).toEqual(bytes);
  const head = await crawler.fetch(card, { method: "HEAD" }, env);
  expect(head.body).toBeNull();
  expect(head.headers.get("Content-Type")).toBe("image/png");
  expect(head.headers.get("Content-Length")).toBeNull();

  const reset = await owner.post(`/api/boards/${board.id}/reset`);
  expect(reset.status).toBe(200);
  const changed = (await reset.json()) as { shareCode: string };
  for (const code of [board.id, board.shareCode]) {
    expect(await (await crawler.fetch(`/b/${code}/preview.png`, {}, env)).text()).toBe(
      "Generic PNG",
    );
  }
  const currentCard = `/b/${changed.shareCode}/preview.png`;
  expect(await (await crawler.fetch(currentCard, {}, env)).arrayBuffer()).toEqual(bytes);
  expect((await owner.post(`/api/boards/${board.id}/delete`)).status).toBe(204);
  expect(await (await crawler.fetch(currentCard, {}, env)).text()).toBe("Generic PNG");
});
