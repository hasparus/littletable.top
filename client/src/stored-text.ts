import { atom, computed } from "tldraw";

import {
  ENGINE_KEYS,
  type EngineKey,
  knownReadings,
  textListing,
  type TextNotice,
  type TextResult,
} from "../../src/text-result";

const RECOVERY_POLL_MS = 5000;
const RETRY_MS = { first: 2000, most: 60_000 };

const pair = (hash: string, engine: EngineKey) => `${hash} ${engine}`;

const pairs = (readings: readonly { engine: string; hash: string }[]) =>
  new Set(knownReadings(readings).map(({ engine, hash }) => pair(hash, engine)));

/**
 * Why there may be reading to do: the room's list arrived or was polled
 * again, new images are watched, or the room said an image was released
 * or is being read.
 */
export type TextNews = "idle" | "images" | "listed" | "reading";

/**
 * The text already read from a set of images, kept in step with their
 * room: which images have text stored, the text itself, and how many are
 * not fully searchable yet. It only loads text; ImageText reads images.
 */
export class StoredText {
  onNews: ((news: TextNews) => void) | null = null;
  /** The engines this browser can read with. */
  readonly engines: readonly EngineKey[];
  readonly #found: (hash: string, readings: TextResult[]) => void;
  readonly #request: (path: string) => Promise<Response>;
  readonly #version = atom("stored text version", 0);
  readonly #results = new Map<string, Map<EngineKey, TextResult>>();
  readonly #fetching = new Set<string>();
  #lists = { failed: new Set<string>(), reading: new Set<string>(), stored: new Set<string>() };
  #images: ReadonlySet<string> = new Set();
  #listed = false;
  #running = false;
  #failures = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  #recoveryDelay: number | undefined;

  /**
   * How many watched images search cannot fully find yet: being read,
   * waiting to be, or read with the text still on its way here.
   */
  readonly pending = computed("images search cannot find yet", () => {
    this.#version.get();
    return [...this.#images].filter((hash) => this.#unfound(hash)).length;
  });

  constructor({
    engines,
    found,
    request,
  }: {
    engines: readonly EngineKey[];
    /** Receives all of an image's readings whenever one more is in hand. */
    found: (hash: string, readings: TextResult[]) => void;
    /** Fetches a path under the board's files. */
    request: (path: string) => Promise<Response>;
  }) {
    this.engines = engines;
    this.#found = found;
    this.#request = request;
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

  #unfound(hash: string) {
    const stored = ENGINE_KEYS.filter((engine) => this.has(hash, engine, "stored"));
    return (
      !this.#listed ||
      ENGINE_KEYS.some((engine) => this.has(hash, engine, "reading")) ||
      stored.some((engine) => this.#results.get(hash)?.has(engine) !== true) ||
      (stored.length === 0 && this.missing(hash).length > 0)
    );
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    document.addEventListener("visibilitychange", this.#retryNow);
    globalThis.addEventListener("online", this.#retryNow);
    void this.refresh();
  }

  /** Stops listening and retrying. Text already loaded is kept for the next start. */
  stop() {
    this.#running = false;
    document.removeEventListener("visibilitychange", this.#retryNow);
    globalThis.removeEventListener("online", this.#retryNow);
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
    if (this.#recoveryTimer !== null) clearTimeout(this.#recoveryTimer);
    this.#retryTimer = null;
    this.#recoveryTimer = null;
  }

  /** Sets which images' text to keep loaded. */
  watch(images: ReadonlySet<string>) {
    const added = [...images].some((hash) => !this.#images.has(hash));
    this.#images = images;
    this.#load();
    this.#changed();
    if (added) this.onNews?.("images");
  }

  /** Fetches the room's list again and loads the stored text it names. */
  async refresh() {
    const first = !this.#listed;
    try {
      const response = await this.#request("/text");
      if (!response.ok) throw new Error(`status ${response.status}`);
      const listing = textListing.validate(await response.json());
      this.#recoveryDelay = listing.recoveryDelay;
      this.#lists = {
        failed: pairs(listing.failed),
        reading: pairs(listing.reading),
        stored: pairs(listing.stored),
      };
      this.#listed = true;
    } catch (error) {
      console.warn("board: could not list the images' text", error);
      this.#retryLater();
    }
    if (!this.#running) return;
    if (this.#recoveryDelay !== undefined && this.#recoveryTimer === null) {
      this.#recoveryTimer = setTimeout(
        () => {
          this.#recoveryTimer = null;
          if (this.#recoveryDelay === undefined) return;
          void this.refresh().then(() => this.onNews?.("listed"));
        },
        Math.max(RECOVERY_POLL_MS, this.#recoveryDelay),
      );
    }
    this.#load();
    this.#changed();
    if (first && this.#listed) this.onNews?.("listed");
  }

  /** Takes the room's news of readings into the list. */
  note(message: TextNotice) {
    for (const { engine, hash } of knownReadings(message.readings)) {
      const id = pair(hash, engine);
      if (message.state === "reading") this.#lists.reading.add(id);
      else this.#lists.reading.delete(id);
      if (message.state === "stored") this.#lists.stored.add(id);
    }
    this.#load();
    this.#changed();
    if (message.state !== "stored") this.onNews?.(message.state);
  }

  /** Keeps a reading, loaded from the room or just made here, and hands the image's readings on. */
  keep(hash: string, engine: EngineKey, result: TextResult) {
    const readings = this.#results.get(hash) ?? new Map<EngineKey, TextResult>();
    this.#results.set(hash, readings.set(engine, result));
    this.#lists.stored.add(pair(hash, engine));
    this.#lists.reading.delete(pair(hash, engine));
    this.#found(hash, [...readings.values()]);
    this.#changed();
  }

  #changed() {
    this.#version.update((version) => version + 1);
  }

  #load() {
    for (const hash of this.#images) {
      for (const engine of ENGINE_KEYS) {
        const id = pair(hash, engine);
        const wanted = this.#lists.stored.has(id) && this.#results.get(hash)?.has(engine) !== true;
        if (wanted && !this.#fetching.has(id)) void this.#fetch(hash, engine);
      }
    }
  }

  async #fetch(hash: string, engine: EngineKey) {
    const id = pair(hash, engine);
    this.#fetching.add(id);
    try {
      const response = await this.#request(`/${hash}/text/${engine}`);
      if (!response.ok) throw new Error(`status ${response.status}`);
      // WARNING: The room checked this reading when it stored it. It is not checked again here.
      const result: TextResult = await response.json();
      this.keep(hash, engine, result);
      this.#failures = 0;
    } catch (error) {
      console.warn("board: could not load an image's text", error);
      this.#retryLater();
    } finally {
      this.#fetching.delete(id);
    }
  }

  // WARNING: A failed list or text request has no later event to redo it, so each failure books one retry.
  #retryLater() {
    if (!this.#running || this.#retryTimer !== null) return;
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
}
