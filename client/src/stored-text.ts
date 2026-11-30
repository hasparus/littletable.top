import { atom, computed } from "@tldraw/state";

import type { PassKeeper } from "./bootstrap";

import {
  ENGINE_KEYS,
  type EngineKey,
  knownReadings,
  textListing,
  type TextNotice,
  type TextResult,
} from "../../src/text-result";

const RECOVERY_POLL_MS = 5000;
const READING_POLL_MS = 40_000;
const RETRY_MS = { first: 2000, most: 60_000 };

const pair = (hash: string, engine: EngineKey) => `${hash} ${engine}`;

const pairs = (readings: readonly { engine: string; hash: string }[]) =>
  new Set(knownReadings(readings).map(({ engine, hash }) => pair(hash, engine)));

/** What this browser's reader is told: there may be an image to read, or others began reading one. */
export type TextReading = { othersRead: () => void; work: () => void };

/**
 * The text already read from one layer's images, kept in step with the
 * layer's room: which images have text stored, the text itself, and how
 * many are not fully searchable yet. A layer has one, whether its editor
 * is open or search only lists it. It only loads text; ImageText reads.
 */
export class StoredText {
  /** The engines this browser can read with. */
  readonly engines: readonly EngineKey[];
  readonly #keeper: Pick<PassKeeper, "request">;
  readonly #version = atom("stored text version", 0);
  readonly #results = new Map<string, Map<EngineKey, TextResult>>();
  readonly #fetching = new Set<string>();
  readonly #heard = new Set<(hash: string) => void>();
  #reader: TextReading | null = null;
  #lists = { failed: new Set<string>(), reading: new Set<string>(), stored: new Set<string>() };
  #images: ReadonlySet<string> = new Set();
  #listed = false;
  #starts = 0;
  #failures = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  #recoveryDelay: number | undefined;

  /**
   * How many watched images search cannot fully find yet: being read,
   * read with the text still on its way here, or waiting for the reader
   * attached in this browser.
   */
  readonly pending = computed("images search cannot find yet", () => {
    this.#version.get();
    return [...this.#images].filter((hash) => this.#unfound(hash)).length;
  });

  constructor(keeper: Pick<PassKeeper, "request">, engines: readonly EngineKey[]) {
    this.#keeper = keeper;
    this.engines = engines;
  }

  get images() {
    return this.#images;
  }

  /** Whether the room's list has arrived at least once. */
  get listed() {
    return this.#listed;
  }

  has(hash: string, engine: EngineKey, list: "failed" | "reading" | "stored") {
    return this.#lists[list].has(pair(hash, engine));
  }

  /** Lists the engines this browser could still read an image with. */
  missing(hash: string) {
    return this.engines.filter(
      (engine) => !this.has(hash, engine, "stored") && !this.has(hash, engine, "failed"),
    );
  }

  /** Returns the readings in hand for an image, one per engine that read it. */
  readings(hash: string) {
    return [...(this.#results.get(hash)?.values() ?? [])];
  }

  #unfound(hash: string) {
    const stored = ENGINE_KEYS.filter((engine) => this.has(hash, engine, "stored"));
    return (
      !this.#listed ||
      ENGINE_KEYS.some((engine) => this.has(hash, engine, "reading")) ||
      stored.some((engine) => this.#results.get(hash)?.has(engine) !== true) ||
      (this.#reader !== null && stored.length === 0 && this.missing(hash).length > 0)
    );
  }

  /** Keeps the list and the text loading until every caller has called the returned function. */
  start() {
    this.#starts++;
    if (this.#starts === 1) {
      // WARNING: Listen on globalThis, where the event bubbles to, so the class loads where there is no document.
      globalThis.addEventListener("visibilitychange", this.#shown);
      globalThis.addEventListener("online", this.#retryNow);
      void this.refresh();
    }
    let on = true;
    return () => {
      if (!on) return;
      on = false;
      this.#starts--;
      if (this.#starts > 0) return;
      globalThis.removeEventListener("visibilitychange", this.#shown);
      globalThis.removeEventListener("online", this.#retryNow);
      if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
      if (this.#recoveryTimer !== null) clearTimeout(this.#recoveryTimer);
      this.#retryTimer = null;
      this.#recoveryTimer = null;
    };
  }

  /** Calls back with an image's hash whenever one more of its readings is in hand. */
  listen(heard: (hash: string) => void) {
    this.#heard.add(heard);
    return () => {
      this.#heard.delete(heard);
    };
  }

  /**
   * Attaches this browser's reader. It is told of work, and unread images
   * count as pending while it is attached, since it will read them.
   */
  attach(reader: TextReading) {
    this.#reader = reader;
    this.#changed();
    return () => {
      if (this.#reader === reader) this.#reader = null;
      this.#changed();
    };
  }

  /** Sets which images' text is wanted here and loads what the room has stored for them. */
  want(images: ReadonlySet<string>) {
    const added = [...images].some((hash) => !this.#images.has(hash));
    this.#images = images;
    void this.#load();
    this.#changed();
    if (added) this.#reader?.work();
  }

  /** Fetches the room's list again and loads the stored text it names. */
  async refresh() {
    const first = !this.#listed;
    const listed = await this.#list();
    if (this.#starts === 0) return;
    this.#pollLater();
    this.#changed();
    if (first && this.#listed) this.#reader?.work();
    void this.#load().then((loaded) => {
      if (listed && loaded) this.#failures = 0;
    });
  }

  /** Takes the room's news of readings into the list. */
  note(notice: TextNotice) {
    for (const { engine, hash } of knownReadings(notice.readings)) {
      const id = pair(hash, engine);
      if (notice.state === "reading") this.#lists.reading.add(id);
      else this.#lists.reading.delete(id);
      if (notice.state === "stored") this.#lists.stored.add(id);
    }
    void this.#load();
    this.#pollLater();
    this.#changed();
    if (notice.state === "idle") this.#reader?.work();
    if (notice.state === "reading") this.#reader?.othersRead();
  }

  /** Keeps a reading, loaded from the room or just made here, and tells the listeners. */
  keep(hash: string, engine: EngineKey, result: TextResult) {
    const readings = this.#results.get(hash) ?? new Map<EngineKey, TextResult>();
    this.#results.set(hash, readings.set(engine, result));
    this.#lists.stored.add(pair(hash, engine));
    this.#lists.reading.delete(pair(hash, engine));
    for (const heard of this.#heard) heard(hash);
    this.#changed();
  }

  #changed() {
    this.#version.update((version) => version + 1);
  }

  // WARNING: A lease that runs out sends no notice. With no reader here to take the image over, only the list shows it ended.
  #pollLater() {
    if (this.#starts === 0 || this.#recoveryTimer !== null) return;
    const unwatched = this.#reader === null && this.#lists.reading.size > 0;
    if (this.#recoveryDelay === undefined && !unwatched) return;
    const wait =
      this.#recoveryDelay === undefined
        ? READING_POLL_MS
        : Math.max(RECOVERY_POLL_MS, this.#recoveryDelay);
    this.#recoveryTimer = setTimeout(() => {
      this.#recoveryTimer = null;
      void this.refresh().then(() => this.#reader?.work());
    }, wait);
  }

  async #list() {
    try {
      const response = await this.#keeper.request("/files/text");
      if (!response.ok) throw new Error(`status ${response.status}`);
      const listing = textListing.validate(await response.json());
      this.#recoveryDelay = listing.recoveryDelay;
      this.#lists = {
        failed: pairs(listing.failed),
        reading: pairs(listing.reading),
        stored: pairs(listing.stored),
      };
      this.#listed = true;
      return true;
    } catch (error) {
      console.warn("board: could not list the images' text", error);
      this.#retryLater();
      return false;
    }
  }

  async #load() {
    const wanted = [...this.#images].flatMap((hash) =>
      ENGINE_KEYS.filter((engine) => {
        const id = pair(hash, engine);
        const kept = this.#results.get(hash)?.has(engine) === true;
        return this.#lists.stored.has(id) && !kept && !this.#fetching.has(id);
      }).map((engine) => this.#fetch(hash, engine)),
    );
    const results = await Promise.all(wanted);
    const loaded = !results.includes(false);
    if (!loaded) this.#retryLater();
    return loaded;
  }

  async #fetch(hash: string, engine: EngineKey) {
    const id = pair(hash, engine);
    this.#fetching.add(id);
    try {
      const response = await this.#keeper.request(`/files/${hash}/text/${engine}`);
      if (response.status === 404) {
        // WARNING: The room listed a reading it no longer has. Retrying cannot bring it back, so count it as given up.
        this.#lists.stored.delete(id);
        this.#lists.failed.add(id);
        this.#changed();
        return true;
      }
      if (!response.ok) throw new Error(`status ${response.status}`);
      // WARNING: The room checked this reading when it stored it. It is not checked again here.
      const result: TextResult = await response.json();
      this.keep(hash, engine, result);
      return true;
    } catch (error) {
      console.warn("board: could not load an image's text", error);
      return false;
    } finally {
      this.#fetching.delete(id);
    }
  }

  // WARNING: A failed list or text request has no later event to redo it, so each failed round books one retry.
  #retryLater() {
    if (this.#starts === 0 || this.#retryTimer !== null) return;
    const wait = Math.min(RETRY_MS.most, RETRY_MS.first * 2 ** this.#failures);
    this.#failures++;
    this.#retryTimer = setTimeout(this.#retryNow, wait);
  }

  readonly #retryNow = () => {
    if (this.#retryTimer === null) return;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    void this.refresh();
  };

  readonly #shown = () => {
    if (document.visibilityState === "visible") this.#retryNow();
  };
}
