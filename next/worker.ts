import { AsyncLocalStorage } from "node:async_hooks";
import next from "open-next-worker";

import type { FrontPage } from "../client/src/front-page";
import type { PageBridge } from "./bridge";

import { type Env, handle, type Pages } from "../src/index";
import { contentSecurityPolicy, harden } from "../src/site";
import { Store } from "../src/standalone/store";

export { BoardRoom, Limiter } from "../src/index";

const bridges = new AsyncLocalStorage<PageBridge>();
globalThis.__tabletopPages = bridges;

const PAGE = /^\/(?:|boards|assistants|b\/[A-Za-z0-9]{1,64}\/?)$/u;
const NEXT_FILE = /^\/(?:_next\/|manifest\.webmanifest$)/u;

function localeOf(request: Request) {
  const requested = [
    new URL(request.url).searchParams.get("lang"),
    ...(request.headers.get("Accept-Language") ?? "")
      .split(",")
      .map((tag) => tag.split(";")[0]?.trim().split("-")[0]),
  ];
  return requested.find((tag) => tag === "en" || tag === "pl") ?? "";
}

const once = <Value>(load: () => Promise<Value>) => {
  let loaded: Promise<Value> | undefined;
  return () => (loaded ??= load());
};

const pages: Pages = {
  async render(request, { config, env, own }, ctx) {
    const { pathname, searchParams } = new URL(request.url);
    const nonce = btoa(String.fromCodePoint(...crypto.getRandomValues(new Uint8Array(18))));
    const headers = new Headers(request.headers);
    headers.set("Content-Security-Policy", contentSecurityPolicy(request, config, nonce));
    headers.set("x-nonce", nonce);
    headers.set("x-tabletop-locale", localeOf(request));
    headers.set("x-tabletop-url", request.url);
    const boardPage = once(() => own.boardPage(request));
    const bridge: PageBridge = {
      assistants: config.assistants === true,
      board: async (shareCode) =>
        env.DB === undefined
          ? null
          : new Store(env.DB, env.BOARD_DATA_SCOPE).byShareCode(shareCode),
      displayName: config.displayName,
      async frontPage(view) {
        if (view === "assistants") {
          const initialPage = await own.assistantsPage(request);
          if (initialPage === "signed-out") return initialPage;
          const page: FrontPage = { initialPage, view };
          return page;
        }
        return {
          failed: searchParams.get("sign-in") === "failed",
          initialPage: await boardPage(),
          view,
        };
      },
      signedIn: () => own.signedIn(request),
    };
    const rendered: Response = await bridges.run(bridge, () =>
      next.fetch(new Request(request, { headers }), env, ctx),
    );
    const page = harden(rendered, request, config, nonce);
    const front = pathname === "/boards" || pathname === "/assistants";
    page.headers.set("Cache-Control", front ? "private, no-store" : "no-cache");
    page.headers.set("X-Robots-Tag", "noindex, nofollow");
    return page;
  },
  takes(request) {
    const { pathname } = new URL(request.url);
    return (
      (request.method === "GET" || request.method === "HEAD") &&
      (PAGE.test(pathname) || NEXT_FILE.test(pathname))
    );
  },
};

export default {
  fetch: (request, env, ctx) => handle(request, env, ctx, pages),
} satisfies ExportedHandler<Env>;
