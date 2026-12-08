import type { DrawerCommit } from "./gizmo-contract";

import { readCapped, sha256Hex, sniff } from "./file-store";
import {
  gizmoSource,
  normalizeGizmoLink,
  isPackageAssetPath,
  normalizeManifest,
  installedManifestSchema,
} from "./gizmo-packages";
import { imageDimensions } from "./image-size";

type Source = NonNullable<ReturnType<typeof gizmoSource>>;
type FetchFile = (url: string, init: RequestInit) => Promise<Response>;
type Stored = { url: string; manifest: string; value?: string | null; revision?: number | null };
const problem = (status: number, error: string) => ({ error, status });
const MAX_PACKAGES = 32;
const MAX_ASSET_BYTES = 4 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;

function deserialize(row: Stored) {
  const manifest = installedManifestSchema.validate(JSON.parse(row.manifest));
  return {
    url: row.url,
    manifest,
    ...(row.value != null &&
      row.revision != null && { drawer: { value: row.value, revision: row.revision } }),
  };
}

export function readInstalledGizmo(sql: SqlStorage, url: string) {
  const row = sql
    .exec<Stored>("SELECT url, manifest FROM gizmo_packages WHERE url = ?", url)
    .toArray()[0];
  return row ? deserialize(row) : null;
}

async function fetchLimited(fetchFile: FetchFile, url: string, max: number) {
  try {
    const response = await fetchFile(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return problem(response.status === 404 ? 404 : 502, "Package download failed");
    }
    const body = await readCapped(response.body, {
      declared: Number(response.headers.get("content-length")),
      max,
    });
    return body === "too-large" ? problem(413, "Package file too large") : body;
  } catch {
    return problem(502, "Package download failed");
  }
}

export async function pinGizmoSource(fetchFile: FetchFile, input: string) {
  const link = normalizeGizmoLink(input);
  if (!link) return problem(400, "Use a GitHub folder or gizmo.json link");
  const pinned = gizmoSource(link);
  if (pinned) return pinned;
  const [, owner, repo, , ...parts] = new URL(link).pathname.split("/");
  const signal = AbortSignal.timeout(8000);
  for (let split = 1; split < parts.length; split++) {
    const ref = encodeURIComponent(parts.slice(0, split).join("/"));
    const url = `https://api.github.com/repos/${owner}/${repo}/commits/${ref}`;
    const response = await fetchFile(url, {
      headers: { Accept: "application/vnd.github.sha", "User-Agent": "Little-Table-Gizmos" },
      redirect: "manual",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([404, 422].includes(response.status)) continue;
      return problem(502, "GitHub revision lookup failed");
    }
    const bytes = await readCapped(response.body, {
      max: 128,
      declared: Number(response.headers.get("content-length")),
    });
    if (!(bytes instanceof ArrayBuffer)) return problem(502, "Invalid GitHub revision");
    const sha = new TextDecoder().decode(bytes).trim();
    if (!/^[a-f\d]{40}$/u.test(sha)) return problem(502, "Invalid GitHub revision");
    const source = gizmoSource(
      `https://github.com/${owner}/${repo}/blob/${sha}/${parts.slice(split).join("/")}`,
    );
    if (source) return source;
  }
  return problem(404, "GitHub revision unavailable");
}

async function loadManifest(fetchFile: FetchFile, source: Source, board: string) {
  const body = await fetchLimited(fetchFile, source.rawManifest, MAX_MANIFEST_BYTES);
  if (!(body instanceof ArrayBuffer)) return body;
  const key = await sha256Hex(new TextEncoder().encode(source.url).buffer);
  const prefix = "/rooms/" + board + "/gizmo-assets/" + key + "/";
  const paths = new Set<string>();
  try {
    const json: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    const manifest = normalizeManifest(json, (path) => {
      paths.add(path);
      return prefix + path;
    });
    return { key, manifest, paths: [...paths] };
  } catch {
    return problem(422, "Invalid Gizmo manifest");
  }
}

export class GizmoStore {
  private readonly inFlight = new Set<Set<string>>();
  private readonly pending = new Map<string, ReturnType<typeof loadManifest>>();
  constructor(
    private readonly sql: SqlStorage,
    private readonly fetchFile: FetchFile,
  ) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS gizmo_drawer_state (url TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS gizmo_packages (url TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL, paths TEXT NOT NULL)",
    );
  }

  async trackRemoval<T>(work: (available: (url: string) => boolean) => Promise<T>) {
    const removed = new Set<string>();
    this.inFlight.add(removed);
    try {
      return await work((url) => !removed.has(url));
    } finally {
      this.inFlight.delete(removed);
    }
  }

  remove(url: string) {
    if (gizmoSource(url)?.url !== url) return false;
    this.sql.exec("DELETE FROM gizmo_drawer_state WHERE url=?", url);
    this.sql.exec("DELETE FROM gizmo_packages WHERE url=?", url);
    for (const removed of this.inFlight) removed.add(url);
    return true;
  }

  list() {
    return this.sql
      .exec<Stored>(
        "SELECT p.url, p.manifest, d.revision, d.value FROM gizmo_packages p LEFT JOIN gizmo_drawer_state d ON d.url=p.url ORDER BY p.rowid",
      )
      .toArray()
      .map(deserialize);
  }

  saveDrawer({ url, revision, value }: DrawerCommit) {
    const piece = readInstalledGizmo(this.sql, url);
    if (piece?.manifest.kind !== "artifact" || piece.manifest.presentation !== "drawer")
      return false;
    const last = this.sql
      .exec<{ revision: number }>("SELECT revision FROM gizmo_drawer_state WHERE url=?", url)
      .toArray()[0];
    if ((last?.revision ?? 0) !== revision) return false;
    this.sql.exec(
      "INSERT OR REPLACE INTO gizmo_drawer_state(url,revision,value) VALUES(?,?,?)",
      url,
      revision + 1,
      value,
    );
    return true;
  }

  private full() {
    return (
      this.sql.exec<{ n: number }>("SELECT count(*) AS n FROM gizmo_packages").one().n >=
      MAX_PACKAGES
    );
  }

  install(
    board: string,
    input: string,
    authorized: () => boolean,
    onInstalled?: (url: string) => void,
  ) {
    return this.trackRemoval((available) =>
      this.installRevision(board, input, authorized, available, onInstalled),
    );
  }

  private async installRevision(
    board: string,
    input: string,
    authorized: () => boolean,
    available: (url: string) => boolean,
    onInstalled?: (url: string) => void,
  ) {
    if (!authorized()) return problem(403, "Forbidden");
    const source = await pinGizmoSource(this.fetchFile, input).catch(() =>
      problem(502, "GitHub revision lookup failed"),
    );
    if (!authorized()) return problem(403, "Forbidden");
    if ("error" in source) return source;
    if (!available(source.url)) return problem(409, "Package removed");
    const existing = readInstalledGizmo(this.sql, source.url);
    if (existing) {
      onInstalled?.(existing.url);
      return existing;
    }
    let pending = this.pending.get(source.url);
    if (!pending) {
      if (this.pending.size >= 4 || this.full()) return problem(429, "Package capacity reached");
      pending = loadManifest(this.fetchFile, source, board).finally(() =>
        this.pending.delete(source.url),
      );
      this.pending.set(source.url, pending);
    }
    const loaded = await pending;
    if (!authorized()) return problem(403, "Forbidden");
    if (!available(source.url)) return problem(409, "Package removed");
    if ("error" in loaded) return loaded;
    const installed = readInstalledGizmo(this.sql, source.url);
    if (installed) {
      onInstalled?.(installed.url);
      return installed;
    }
    if (this.full()) return problem(429, "Package capacity reached");
    this.sql.exec(
      "INSERT INTO gizmo_packages(url, key, manifest, paths) VALUES (?, ?, ?, ?)",
      source.url,
      loaded.key,
      JSON.stringify(loaded.manifest),
      JSON.stringify(loaded.paths),
    );
    onInstalled?.(source.url);
    return { url: source.url, manifest: loaded.manifest };
  }

  private assetSource(key: string, path: string) {
    if (!isPackageAssetPath(path)) return null;
    const row = this.sql
      .exec<{ url: string }>(
        "SELECT url FROM gizmo_packages WHERE key = ? AND EXISTS (SELECT 1 FROM json_each(paths) WHERE value = ?)",
        key,
        path,
      )
      .toArray()[0];
    if (!row) return null;
    const source = gizmoSource(row.url);
    return source ? source.rawDirectory + path : null;
  }

  async asset(key: string, path: string, head: boolean, range: string | null) {
    const url = this.assetSource(key, path);
    if (url === null) return new Response(null, { status: 404 });
    const body = await fetchLimited(this.fetchFile, url, MAX_ASSET_BYTES);
    if (!(body instanceof ArrayBuffer)) return new Response(body.error, { status: body.status });
    const bytes = new Uint8Array(body);
    let type: string;
    if (/\.mp3$/iu.test(path)) {
      const id3 = bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51;
      const frame = bytes[0] === 255 && (bytes[1]! & 0b1110_0110) === 0b1110_0010;
      if (bytes.length < 10 || !(id3 || frame)) return new Response(null, { status: 415 });
      type = "audio/mpeg";
    } else {
      const image = sniff(bytes.subarray(0, 32));
      if (image !== "image/webp" && image !== "image/jpeg" && image !== "image/png")
        return new Response(null, { status: 415 });
      const dimensions = imageDimensions(bytes);
      if (!dimensions || dimensions.width > 4096 || dimensions.height > 4096)
        return new Response(null, { status: 415 });
      type = image;
    }
    const headers = new Headers({
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": String(bytes.length),
      "Content-Type": type,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    });
    if (type === "audio/mpeg") {
      headers.set("Accept-Ranges", "bytes");
      const match = !head && range && /^bytes=(\d*)-(\d*)$/u.exec(range);
      if (match && (match[1] || match[2])) {
        const start = match[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match[2]));
        const end =
          match[1] && match[2] ? Math.min(bytes.length - 1, Number(match[2])) : bytes.length - 1;
        if (start > end)
          return new Response(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${bytes.length}` },
          });
        headers.set("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
        headers.set("Content-Length", String(end - start + 1));
        return new Response(body.slice(start, end + 1), { status: 206, headers });
      }
    }
    return new Response(head ? null : body, { headers });
  }
}
