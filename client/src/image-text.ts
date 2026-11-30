import type { BoardFiles } from "./assets";
import type { PassKeeper } from "./bootstrap";
import type { StoredText } from "./stored-text";
import type { EngineOutcome } from "./text-reader";

import {
  type EngineKey,
  KEY_OF,
  TEXT_ENGINES,
  TEXT_FORMAT,
  type TextResult,
  type TextSource,
} from "../../src/text-result";
import { TextReader } from "./text-reader";
import { PARAMS, savingData } from "./text-support";

const IDLE_MS = 4000;
const RENEW_MS = 10_000;
const TAKEOVER_MS = 32_000;
const FALLBACK_MS = 5 * 60_000;
const BACKOFF_MS = { first: 30_000, most: 10 * 60_000 };

type Claim = { engines: EngineKey[]; hash: string; lease: string };

const INPUT = ["pointerdown", "keydown", "wheel"] as const;

/**
 * Reads the board's unread images in this browser, one claimed from the
 * room at a time, and stores what it reads. Which images have text, and
 * loading it, is StoredText's work.
 */
export class ImageText {
  readonly #files: BoardFiles;
  readonly #keeper: PassKeeper;
  readonly #texts: StoredText;
  readonly #reader = new TextReader();
  readonly #own = new Set<string>();
  #reading: string | null = null;
  #lastInput = 0;
  #failures = 0;
  #notBefore = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #disposed = false;
  readonly #stops: (() => void)[] = [];

  constructor({
    files,
    keeper,
    texts,
  }: {
    files: BoardFiles;
    keeper: PassKeeper;
    texts: StoredText;
  }) {
    this.#files = files;
    this.#keeper = keeper;
    this.#texts = texts;
  }

  /** Starts reading. The returned function stops it and releases an image it was reading. */
  start() {
    this.#stops.push(this.#texts.start());
    const input = () => {
      this.#lastInput = performance.now();
    };
    for (const type of INPUT)
      document.addEventListener(type, input, { capture: true, passive: true });
    const shown = () => this.#schedule(0);
    document.addEventListener("visibilitychange", shown);
    this.#stops.push(() => {
      for (const type of INPUT) document.removeEventListener(type, input, { capture: true });
      document.removeEventListener("visibilitychange", shown);
    });
    this.#files.onUploaded = (hash) => {
      this.#own.add(hash);
      this.#schedule(0);
    };
    this.#stops.push(
      this.#texts.attach({
        othersRead: () => {
          if (this.#reading === null) this.#wait();
        },
        work: () => this.#schedule(0),
      }),
    );
    this.#schedule(0);
    return () => this.#dispose();
  }

  #dispose() {
    this.#disposed = true;
    for (const stop of this.#stops) stop();
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#files.onUploaded = null;
    this.#reader.stop();
  }

  async #request(path: string, init: RequestInit = {}): Promise<Response> {
    return this.#keeper.request(`/files${path}`, init);
  }

  #candidates(): string[] {
    return [...new Set([...this.#texts.images, ...this.#own])].filter(
      (hash) => this.#texts.missing(hash).length > 0,
    );
  }

  #wait(): void {
    const othersReading = this.#candidates().some((hash) =>
      this.#texts.missing(hash).some((key) => this.#texts.has(hash, key, "reading")),
    );
    this.#schedule(othersReading ? TAKEOVER_MS : FALLBACK_MS);
  }

  #schedule(ms: number): void {
    if (this.#disposed) return;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#tick();
    }, ms);
  }

  async #tick(): Promise<void> {
    // WARNING: Before the room's list arrives every image looks unread, so wait for it; its arrival is news that ticks again.
    if (this.#disposed || this.#reading !== null || !this.#texts.listed) return;
    if (this.#texts.engines.length === 0 || document.visibilityState === "hidden") return;
    // WARNING: Lease expiration sends no notice. Include images other browsers were reading so the room can reclaim them.
    const candidates = this.#candidates();
    if (candidates.length === 0) return;
    const prefer = candidates.find((hash) => this.#own.has(hash)) ?? null;
    if (prefer === null) {
      const now = performance.now();
      const wait = Math.max(this.#lastInput + IDLE_MS, this.#notBefore) - now;
      if (wait > 0) return this.#schedule(wait);
      if (savingData()) return;
    }
    let claim: Claim | null = null;
    try {
      const response = await this.#request("/text/claim", {
        body: JSON.stringify({ candidates, engines: this.#texts.engines, prefer }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (response.status === 200) claim = (await response.json()) as Claim;
      else if (response.status !== 204) throw new Error(`status ${response.status}`);
    } catch (error) {
      console.warn("board: could not claim an image to read", error);
      this.#backOff();
      return this.#schedule(this.#notBefore - performance.now());
    }
    if (claim === null) {
      await this.#texts.refresh();
      return this.#wait();
    }
    await this.#read(claim);
    this.#schedule(0);
  }

  #backOff(): void {
    this.#failures++;
    const wait = Math.min(BACKOFF_MS.most, BACKOFF_MS.first * 2 ** (this.#failures - 1));
    this.#notBefore = performance.now() + wait;
  }

  async #read(claim: Claim): Promise<void> {
    const { hash, lease } = claim;
    this.#reading = hash;
    const renew = setInterval(() => {
      void this.#request("/text/renew", {
        body: JSON.stringify({ lease }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }).catch(() => null);
    }, RENEW_MS);
    const failed: EngineKey[] = [];
    const source: TextSource = this.#own.has(hash) ? "uploader" : "peer";
    const started = performance.now();
    try {
      const image = await this.#request(`/${hash}`);
      if (!image.ok) throw new Error(`image ${image.status}`);
      const bytes = await image.arrayBuffer();
      const names = claim.engines.map((key) => TEXT_ENGINES[key].name);
      const uploads: Promise<unknown>[] = [];
      await this.#reader.read(bytes, names, (outcome) => {
        uploads.push(
          this.#store(hash, outcome, source).catch((error: unknown) => {
            console.warn("board: an image's text did not store", error);
            failed.push(KEY_OF[outcome.engine]);
          }),
        );
      });
      await Promise.all(uploads);
    } catch (error) {
      console.warn("board: could not read an image", error);
      for (const key of claim.engines) if (!failed.includes(key)) failed.push(key);
    } finally {
      clearInterval(renew);
      performance.measure("image-text:read", { detail: { hash }, start: started });
      this.#own.delete(hash);
      this.#reading = null;
    }
    if (failed.length > 0) this.#backOff();
    else this.#failures = 0;
    await this.#request("/text/release", {
      body: JSON.stringify({ failed, lease }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    }).catch(() => null);
  }

  async #store(hash: string, outcome: EngineOutcome, source: TextSource): Promise<void> {
    if ("failed" in outcome) throw new Error(`${outcome.engine}: ${outcome.failed}`);
    const key = KEY_OF[outcome.engine];
    const { model, name, version } = TEXT_ENGINES[key];
    const body = {
      engine: { model, name, params: PARAMS[name], version },
      format: TEXT_FORMAT,
      image: { height: outcome.size.height, sha256: hash, width: outcome.size.width },
      lines: outcome.lines,
      source,
    };
    const response = await this.#request(`/${hash}/text/${key}`, {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "PUT",
    });
    if (!response.ok) throw new Error(`${key}: status ${response.status}`);
    this.#texts.keep(hash, key, (await response.json()) as TextResult);
  }
}
