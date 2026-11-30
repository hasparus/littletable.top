import type { TLPageId } from "@tldraw/tlschema";

import { afterEach, describe, expect, it, vi } from "vitest";

import { SecretList } from "../client/src/search-secret";
import { StoredText } from "../client/src/stored-text";
import { toShapeId } from "../src/ops/records";
import { type EngineKey, TEXT_ENGINES, type TextResult } from "../src/text-result";

// The browser's side of stored image text, with the room played by a
// function: what the room lists and serves decides what search may
// promise, and a request that fails must not leave text missing for good.

const SHA = "c".repeat(64);
const ENGINE: EngineKey = "tesseract-6.0.1";
const PAGE = "page:crypt" as TLPageId;

const reading: TextResult = {
  createdAt: "2026-11-30T10:00:00.000Z",
  engine: { ...TEXT_ENGINES[ENGINE], params: {} },
  format: "ocr/1",
  image: { height: 1000, sha256: SHA, width: 1000 },
  lines: [
    {
      box: [100, 100, 420, 140],
      words: [
        { b: [100, 100, 240, 140], c: 0.95, t: "Zatoka" },
        { b: [260, 100, 420, 140], c: 0.95, t: "Śledziowa" },
      ],
    },
  ],
  source: "uploader",
};

type Answer = () => Promise<Response> | Response;

/** A room that answers each path from a queue, repeating its last answer. */
function room(answers: Record<string, Answer[]>) {
  const asked: string[] = [];
  const request = async (path: string) => {
    asked.push(path);
    const queue = answers[path];
    if (queue === undefined) return new Response("Not found", { status: 404 });
    return (queue.length > 1 ? queue.shift()! : queue[0]!)();
  };
  return { asked, request };
}

/** A response the test serves when it chooses to. */
function held() {
  let serve: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((resolve) => {
    serve = resolve;
  });
  return { promise, serve };
}

const listing = (stored: { engine: string; hash: string }[]) => () =>
  Response.json({ failed: [], reading: [], stored });
const text = `/files/${SHA}/text/${ENGINE}`;

afterEach(() => {
  vi.useRealTimers();
});

describe("the text stored for a layer's images", () => {
  it("counts an image until its stored text has arrived, then hands it to listeners", async () => {
    const served = held();
    const { request } = room({
      "/files/text": [listing([{ engine: ENGINE, hash: SHA }])],
      [text]: [() => served.promise],
    });
    const texts = new StoredText({ request }, []);
    const heard: string[] = [];
    texts.listen((hash) => heard.push(hash));
    const stop = texts.start();
    texts.want(new Set([SHA]));
    expect(texts.pending.get()).toBe(1);
    await vi.waitFor(() => expect(texts.listed).toBe(true));
    expect(texts.pending.get()).toBe(1);
    expect(texts.readings(SHA)).toEqual([]);

    served.serve(Response.json(reading));
    await vi.waitFor(() => expect(texts.pending.get()).toBe(0));
    expect(texts.readings(SHA)).toEqual([reading]);
    expect(heard).toEqual([SHA]);
    stop();
  });

  it("tries a failed download again and then has the text", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { asked, request } = room({
      "/files/text": [listing([{ engine: ENGINE, hash: SHA }])],
      [text]: [() => new Response("Busy", { status: 503 }), () => Response.json(reading)],
    });
    const texts = new StoredText({ request }, []);
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.waitFor(() => expect(asked.filter((path) => path === text)).toHaveLength(1));
    expect(texts.pending.get()).toBe(1);

    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(() => expect(texts.readings(SHA)).toEqual([reading]));
    expect(texts.pending.get()).toBe(0);
    stop();
  });

  it("gives up on a reading the room listed but no longer has", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { asked, request } = room({ "/files/text": [listing([{ engine: ENGINE, hash: SHA }])] });
    const texts = new StoredText({ request }, []);
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.waitFor(() => expect(asked).toContain(text));
    await vi.waitFor(() => expect(texts.pending.get()).toBe(0));

    await vi.advanceTimersByTimeAsync(120_000);
    expect(asked.filter((path) => path === text)).toHaveLength(1);
    stop();
  });

  it("leaves out a reading by an engine this build does not know", async () => {
    const { asked, request } = room({
      "/files/text": [listing([{ engine: "engine-from-the-future", hash: SHA }])],
    });
    const texts = new StoredText({ request }, []);
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.waitFor(() => expect(texts.listed).toBe(true));
    expect(texts.pending.get()).toBe(0);
    expect(asked).toEqual(["/files/text"]);
    stop();
  });

  it("asks the room again while an image is being read and nothing here reads", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reading = () =>
      Response.json({ failed: [], reading: [{ engine: ENGINE, hash: SHA }], stored: [] });
    const { request } = room({ "/files/text": [reading, listing([])] });
    const texts = new StoredText({ request }, []);
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.waitFor(() => expect(texts.listed).toBe(true));
    expect(texts.pending.get()).toBe(1);

    await vi.advanceTimersByTimeAsync(40_000);
    await vi.waitFor(() => expect(texts.pending.get()).toBe(0));
    stop();
  });

  it("counts an unread image only while this browser's reader is attached", async () => {
    const { request } = room({ "/files/text": [listing([])] });
    const texts = new StoredText({ request }, [ENGINE]);
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.waitFor(() => expect(texts.listed).toBe(true));
    expect(texts.missing(SHA)).toEqual([ENGINE]);
    expect(texts.pending.get()).toBe(0);

    const detach = texts.attach({ othersRead: () => undefined, work: () => undefined });
    expect(texts.pending.get()).toBe(1);
    detach();
    expect(texts.pending.get()).toBe(0);
    stop();
  });

  it("follows the room's notices as an image is read, stored and released", async () => {
    const { request } = room({
      "/files/text": [listing([])],
      [text]: [() => Response.json(reading)],
    });
    const texts = new StoredText({ request }, []);
    const told: string[] = [];
    texts.attach({ othersRead: () => told.push("others read"), work: () => told.push("work") });
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.waitFor(() => expect(texts.listed).toBe(true));
    expect(texts.pending.get()).toBe(0);
    const notice = (state: "idle" | "reading" | "stored") =>
      texts.note({ readings: [{ engine: ENGINE, hash: SHA }], state, type: "image-text" });

    notice("reading");
    expect(texts.pending.get()).toBe(1);
    expect(told.at(-1)).toBe("others read");

    notice("stored");
    await vi.waitFor(() => expect(texts.readings(SHA)).toEqual([reading]));
    expect(texts.pending.get()).toBe(0);

    notice("idle");
    expect(told.at(-1)).toBe("work");
    stop();
  });

  it("lists the room again when the list itself could not be fetched", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { request } = room({
      "/files/text": [() => new Response("Busy", { status: 503 }), listing([])],
    });
    const texts = new StoredText({ request }, []);
    const stop = texts.start();
    texts.want(new Set([SHA]));
    await vi.advanceTimersByTimeAsync(0);
    expect(texts.listed).toBe(false);
    expect(texts.pending.get()).toBe(1);

    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(() => expect(texts.listed).toBe(true));
    expect(texts.pending.get()).toBe(0);
    stop();
  });
});

describe("the secret layer read from its room's list", () => {
  const map = toShapeId("map");
  const note = toShapeId("ambush");
  const list = {
    entries: [
      { id: note, page: PAGE, place: "Ambush site", text: "An ambush past the bridge" },
      { id: map, image: SHA, page: PAGE },
    ],
    pages: [
      { id: PAGE, index: "a1", name: "Crypt" },
      { id: "page:vault", index: "a2", name: "Vault" },
    ],
  };

  it("finds listed text at once and an image's text when it has loaded", async () => {
    const served = held();
    const { request } = room({
      "/files/text": [listing([{ engine: ENGINE, hash: SHA }])],
      "/search": [() => Response.json(list)],
      [text]: [() => served.promise],
    });
    const secret = new SecretList({ request }, new StoredText({ request }, []));
    const stop = secret.watch();
    await vi.waitFor(() => expect(secret.state.get()).toBe("ready"));
    expect(secret.search("ambush").map((hit) => hit.doc.kind)).toEqual(["place"]);
    expect(secret.places()).toMatchObject([{ id: note, name: "Ambush site", page: PAGE }]);
    expect(secret.pageName(PAGE)).toBe("Crypt");
    expect(secret.search("sledziowa")).toEqual([]);
    expect(secret.pending.get()).toBe(1);

    served.serve(Response.json(reading));
    await vi.waitFor(() => expect(secret.pending.get()).toBe(0));
    expect(secret.search("sledziowa").map((hit) => [hit.doc.shape, hit.doc.kind])).toEqual([
      [map, "ocr"],
    ]);
    stop();
  });

  it("says the layer could not be searched when its list cannot be fetched, not when a download fails", async () => {
    const down = room({ "/search": [() => new Response("Busy", { status: 503 })] });
    const failed = new SecretList(down, new StoredText(down, []));
    const stopFailed = failed.watch();
    await vi.waitFor(() => expect(failed.state.get()).toBe("failed"));
    stopFailed();

    const flaky = room({
      "/files/text": [listing([{ engine: ENGINE, hash: SHA }])],
      "/search": [() => Response.json(list)],
      [text]: [() => new Response("Busy", { status: 503 })],
    });
    const listed = new SecretList(flaky, new StoredText(flaky, []));
    const stop = listed.watch();
    await vi.waitFor(() => expect(flaky.asked).toContain(text));
    expect(listed.state.get()).toBe("ready");
    expect(listed.pending.get()).toBe(1);
    stop();
  });
});
