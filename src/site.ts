import type { FrontState } from "../client/src/front-app";
import type { FrontPage, FrontView } from "../client/src/front-page";
import type { Config, Hosts, StandaloneConfig } from "./config";
import type { PreviewBindings } from "./share-preview";
import type { Standalone } from "./standalone/routes";
import type { Board } from "./standalone/store";

import { COPY } from "../client/src/copy";
import { FRONT_COPY, FRONT_TITLES } from "../client/src/front-copy";
import { ASSISTANTS_SIGN_IN, PROFILE_SIGN_IN } from "../client/src/front-page";
import { trackerOrigin, trackerOrigins } from "./owlbear-practice-source";
import { renderFront } from "./render-front";
import { composeBoardPreview } from "./share-preview";
import { claimsOf } from "./standalone/routes";
import { Store } from "./standalone/store";

/** Redirects aliases to the same path on the primary host before routing. */
export function aliasRedirect(request: Request, hosts: Hosts): Response | null {
  if (hosts.primary === null) return null;
  const url = new URL(request.url);
  if (!hosts.aliases.includes(url.hostname)) return null;
  url.hostname = hosts.primary;
  return Response.redirect(url.toString(), 308);
}

// WARNING: The OCR workers need `wasm-unsafe-eval`, which allows WebAssembly without allowing JavaScript eval.
const SCRIPT_SRC = ["'self'", "'wasm-unsafe-eval'"];
const WORKER_SRC = ["'self'"];

// WARNING: The editor offers embeds only for these sites (EMBEDS in client/src/board-editors.tsx). Keep the two lists in step.
const EMBED_FRAMES = [
  "https://www.youtube.com",
  "https://www.figma.com",
  "https://embed.figma.com",
];

export function contentSecurityPolicy(request: Request, config: Config, framable = false): string {
  const { host, protocol } = new URL(request.url);
  const socket = `${protocol === "https:" ? "wss" : "ws"}://${host}`;
  const connect = ["'self'", socket];
  if (config.mode === "hosted") connect.push(config.hostOrigin);
  const directives: Record<string, string[]> = {
    "base-uri": ["'none'"],
    "connect-src": connect,
    "default-src": ["'none'"],
    "font-src": ["'self'"],
    "form-action": ["'none'"],
    "frame-ancestors": [framable ? "*" : "'none'"],
    "frame-src": EMBED_FRAMES,
    // WARNING: Blocking blob: images breaks tldraw's preview while the upload is in flight.
    "img-src": ["'self'", "data:", "blob:"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'"],
    "object-src": ["'none'"],
    "script-src": SCRIPT_SRC,
    // WARNING: Blocking inline style attributes breaks positioning of tldraw shapes.
    "style-src": ["'self'", "'unsafe-inline'"],
    "worker-src": WORKER_SRC,
  };
  const page = new URL(request.url);
  if (/^\/dev\/gizmos\/?$/u.test(page.pathname) && page.searchParams.has("owlbear")) {
    const origins = trackerOrigins(page);
    directives["frame-src"] = origins;
    connect.push(...origins);
  } else if (SHELL.test(page.pathname)) {
    const publisher = config.trackerPublisher ?? trackerOrigin;
    directives["frame-src"] = [...EMBED_FRAMES, publisher, page.origin + "/gizmo-frame"];
    connect.push(publisher);
  } else if (/^\/dev\/gizmos\/?$/u.test(page.pathname)) {
    directives["frame-src"] = [...EMBED_FRAMES, page.origin + "/gizmo-frame"];
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

// WARNING: Apply the policy to static files too so direct requests for index.html cannot bypass it.
/**
 * A framable page may be shown inside another site's page. Only a standalone
 * board is: its cookies are not sent inside another site, so the person in the
 * frame is a guest with no more rights than the share link gives its holder.
 */
export function harden(
  response: Response,
  request: Request,
  config: Config,
  framable = false,
): Response {
  const hardened = new Response(response.body, response);
  const { headers } = hardened;
  headers.set("Content-Security-Policy", contentSecurityPolicy(request, config, framable));
  headers.set("X-Content-Type-Options", "nosniff");
  // WARNING: Sending referrers could leak the share code in the board URL.
  headers.set("Referrer-Policy", "no-referrer");
  if (!framable) headers.set("X-Frame-Options", "DENY");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()",
  );
  if (new URL(request.url).protocol === "https:") {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return hardened;
}

const SHELL = /^\/b\/([A-Za-z0-9]{1,64})\/?$/u;
const BOARD_PREVIEW = /^\/b\/([A-Za-z0-9]{1,64})\/preview\.png$/u;
const WEBSITE_DESCRIPTION =
  "Draw maps, roll dice, and play tabletop games together on a shared whiteboard.";
// WARNING: Only use immutable caching for paths that carry content hashes in their file or folder name.
const HASHED = /^\/assets\//u;

async function shell(
  request: Request,
  assets: Fetcher,
  config: Config,
  framable = false,
): Promise<Response> {
  const page = harden(
    await assets.fetch(new URL("/index.html", request.url), { method: request.method }),
    request,
    config,
    framable,
  );
  page.headers.set("Cache-Control", "no-cache");
  page.headers.set("X-Robots-Tag", "noindex, nofollow");
  return page;
}

const htmlAttribute = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

type PageView = "board" | "landing" | FrontView;

const unwrap = { element: (template: Element) => void template.removeAndKeepContent() };
const drop = { element: (template: Element) => void template.remove() };

function withPartsFor(page: HTMLRewriter, view: PageView, prerender = true) {
  const mine = `template[data-for~="${view}"]`;
  // WARNING: The board list warms the editor on intent from the preloads template (client/src/index.ts).
  const kept = view === "boards" ? ":not([data-board-preloads])" : "";
  const parts = page
    .on(`template[data-for]:not([data-for~="${view}"])${kept}`, drop)
    .on(`${mine}${prerender ? "" : ":not([data-board-prerender])"}`, unwrap);
  return prerender ? parts : parts.on(`${mine}[data-board-prerender]`, drop);
}

function localeOf(request: Request) {
  const requested = [
    new URL(request.url).searchParams.get("lang"),
    ...(request.headers.get("Accept-Language") ?? "")
      .split(",")
      .map((tag) => tag.split(";")[0]?.trim().split("-")[0]),
  ];
  return requested.find((tag) => tag === "en" || tag === "pl");
}

// WARNING: Link preview crawlers need metadata in the HTML before client JavaScript runs.
function withOpenGraph(
  page: Response,
  request: Request,
  config: StandaloneConfig,
  board: Board | null = null,
) {
  const url = new URL(request.url);
  const view = url.pathname === "/" ? "landing" : "board";
  const boardTitle = board?.title;
  const illustrated = board?.hasThumbnail === true;
  if (!page.ok || page.body === null) return page;
  const title =
    boardTitle === undefined ? config.displayName : `${boardTitle} · ${config.displayName}`;
  const description =
    boardTitle === undefined
      ? WEBSITE_DESCRIPTION
      : `Join ${boardTitle} on ${config.displayName}. ${WEBSITE_DESCRIPTION}`;
  const graph = {
    description,
    image: new URL(illustrated ? `/b/${board.shareCode}/preview.png` : "/open-graph.png", url).href,
    "image:alt": illustrated
      ? `Little Table board: ${board.title}`
      : "Little Table logo and tabletop dice",
    "image:height": "630",
    "image:type": "image/png",
    "image:width": "1200",
    site_name: config.displayName,
    title,
    type: "website",
    url: new URL(url.pathname.replace(/\/$/u, "") || "/", url).href,
  };
  const claims = claimsOf(request);
  // WARNING: A guest without a name meets the name form, and a missing board its notice: neither shows the board's interface.
  const known = view === "landing" || (board !== null && (claims.member || claims.guest));
  let locale = localeOf(request);
  // WARNING: The page now differs by cookie, so a shared cache must not keep it.
  page.headers.set("Cache-Control", "private, no-cache");
  return withPartsFor(new HTMLRewriter(), view, known)
    .on("html", {
      element(html) {
        locale ??= html.getAttribute("lang") === "pl" ? "pl" : "en";
      },
    })
    .on("a[data-public-board-account]", {
      element(link) {
        if (!claims.member) return;
        link.setAttribute("href", "/boards");
        link.setInnerContent(COPY.en.myBoards);
      },
    })
    .on("button[data-prerender-share]", {
      element(button) {
        button.setInnerContent(COPY[locale ?? "en"].share);
      },
    })
    .on("head", {
      element: (head) => {
        const tags = Object.entries(graph).map(
          ([name, value]) => `<meta property="og:${name}" content="${htmlAttribute(value)}">`,
        );
        head.append(
          `<meta name="description" content="${htmlAttribute(description)}">${tags.join("")}`,
          { html: true },
        );
      },
    })
    .on("head title", {
      element: (element) => {
        element.setInnerContent(title);
      },
    })
    .transform(page);
}

const FRONT_PAGES = {
  assistants: {
    load: async (own, request) => {
      const initialPage = await own.assistantsPage(request);
      if (initialPage === "signed-out") return initialPage;
      const page: FrontPage = { initialPage, view: "assistants" };
      return page;
    },
    signIn: ASSISTANTS_SIGN_IN,
  },
  boards: {
    load: async (own, request) => ({
      failed: new URL(request.url).searchParams.get("sign-in") === "failed",
      initialPage: await own.boardPage(request),
      view: "boards",
    }),
    signIn: null,
  },
  profile: {
    load: async (own, request) => {
      const initialPage = await own.profilePage(request);
      if (initialPage === "signed-out") return initialPage;
      const page: FrontPage = { initialPage, view: "profile" };
      return page;
    },
    signIn: PROFILE_SIGN_IN,
  },
} satisfies Record<
  FrontView,
  {
    load: (own: Standalone, request: Request) => Promise<FrontPage | "signed-out">;
    signIn: string | null;
  }
>;

/** Serves an account page rendered for hydration inside the app shell. */
export async function serveFront(
  request: Request,
  assets: Fetcher,
  config: StandaloneConfig,
  own: Standalone,
  view: FrontView,
) {
  const { load, signIn } = FRONT_PAGES[view];
  const data = request.method === "HEAD" ? null : await load(own, request);
  const signedOut =
    data === null ? signIn !== null && !(await own.signedIn(request)) : data === "signed-out";
  if (signedOut && signIn !== null) {
    return harden(Response.redirect(new URL(signIn, request.url), 302), request, config);
  }
  const page = await shell(request, assets, config);
  page.headers.set("Cache-Control", "private, no-store");
  if (!page.ok || page.body === null || data === null || data === "signed-out") return page;
  let locale = localeOf(request);
  const name = config.displayName;
  return withPartsFor(new HTMLRewriter(), view)
    .on("html", {
      element(html) {
        locale ??= html.getAttribute("lang") === "pl" ? "pl" : "en";
        html.setAttribute("lang", locale);
      },
    })
    .on("head title", {
      element(title) {
        if (data.initialPage === "signed-out") return;
        const copy = FRONT_COPY[locale ?? "en"];
        title.setInnerContent(`${copy[FRONT_TITLES[view]]} · ${name}`);
      },
    })
    .on("[data-board-root]", {
      element(root) {
        const state: FrontState = { locale: locale ?? "en", name, page: data };
        root.setAttribute("class", "fixed inset-0 overflow-y-auto bg-background");
        root.setInnerContent(renderFront(state), { html: true });
        root.after(
          `<script type="application/json" id="front-state">${JSON.stringify(state).replaceAll("<", String.raw`\u003c`)}</script>`,
          { html: true },
        );
      },
    })
    .transform(page);
}

type SiteBindings = PreviewBindings & { BOARD_DATA_SCOPE?: string; DB?: D1Database };

export async function serveSite(
  request: Request,
  env: SiteBindings,
  config: Config,
): Promise<Response> {
  const { ASSETS: assets, DB: database } = env;
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return harden(new Response("Method not allowed", { status: 405 }), request, config);
  }
  if (url.pathname === "/research/gizmos/") {
    const index = new Request(new URL("index.html", url), request);
    return harden(await assets.fetch(index), request, config);
  }
  if (/^\/dev\/gizmos\/?$/.test(url.pathname)) return shell(request, assets, config);
  if (url.pathname === "/") {
    if (config.mode === "hosted") {
      return harden(Response.redirect(config.homeUrl, 302), request, config);
    }
    return withOpenGraph(await shell(request, assets, config), request, config);
  }
  const imageCode = BOARD_PREVIEW.exec(url.pathname)?.[1];
  if (imageCode !== undefined && config.mode === "standalone") {
    const board =
      database === undefined
        ? null
        : await new Store(database, env.BOARD_DATA_SCOPE).byShareCode(imageCode);
    let preview: Response | null = null;
    if (board?.hasThumbnail === true) {
      preview =
        request.method === "HEAD"
          ? new Response(null, { headers: { "Content-Type": "image/png" } })
          : await composeBoardPreview(url, board, env);
    }
    const image =
      preview ?? (await assets.fetch(new URL("/open-graph.png", url), { method: request.method }));
    const response = harden(image, request, config);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
  const shareCode = SHELL.exec(url.pathname)?.[1];
  if (shareCode !== undefined) {
    const page = await shell(request, assets, config, config.mode === "standalone");
    if (config.mode === "hosted" || !page.ok || page.body === null) return page;
    const board =
      database === undefined
        ? null
        : await new Store(database, env.BOARD_DATA_SCOPE).byShareCode(shareCode);
    return withOpenGraph(page, request, config, board);
  }
  const assetRequest =
    url.pathname === "/docs" || url.pathname === "/docs/"
      ? new Request(new URL("/docs/index.html", url), request)
      : request;
  const file = harden(await assets.fetch(assetRequest), request, config);
  if (file.ok && HASHED.test(url.pathname)) {
    file.headers.set("Cache-Control", "public, max-age=31536000, immutable");
    file.headers.set("Access-Control-Allow-Origin", "*");
  }
  return file;
}
