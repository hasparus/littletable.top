import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { type Env, handle } from "../src/index";
import { Browser, ORIGIN, standaloneEnv } from "./standalone-support";

const worker = (exports as unknown as { default: { fetch: typeof fetch } }).default;
const testEnv = env as unknown as { PRIMARY_HOST?: string };

const get = (url: string, init: RequestInit = {}) =>
  worker.fetch(new Request(url, { redirect: "manual", ...init }));

function directives(response: Response): Map<string, string[]> {
  const policy = response.headers.get("Content-Security-Policy") ?? "";
  return new Map(
    policy.split(";").map((directive) => {
      const [name = "", ...sources] = directive.trim().split(/\s+/u);
      return [name, sources];
    }),
  );
}

describe("the board shell", () => {
  it.each(["/b/AbC123xyz789", "/b/AbC123xyz789/"])("is served at %s", async (path) => {
    const response = await get(`https://board.test${path}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^text\/html/u);
    expect(await response.text()).toContain("data-board-root");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("carries a policy that allows the board and nothing else", async () => {
    const policy = directives(await get("https://board.test/b/AbC123xyz789"));

    expect(Object.fromEntries(policy)).toEqual({
      "base-uri": ["'none'"],
      "connect-src": [
        "'self'",
        "wss://board.test",
        "http://localhost:8000",
        "https://initiative-tracker.owlbear.rodeo",
      ],
      "default-src": ["'none'"],
      "font-src": ["'self'"],
      "form-action": ["'none'"],
      "frame-ancestors": ["'none'"],
      "frame-src": [
        "https://www.youtube.com",
        "https://www.figma.com",
        "https://embed.figma.com",
        "https://initiative-tracker.owlbear.rodeo",
        "https://board.test/gizmo-frame",
      ],
      "img-src": ["'self'", "data:", "blob:"],
      "manifest-src": ["'self'"],
      "media-src": ["'self'"],
      "object-src": ["'none'"],
      "script-src": ["'self'", "'wasm-unsafe-eval'"],
      "style-src": ["'self'", "'unsafe-inline'"],
      "worker-src": ["'self'"],
    });
  });

  it("allows the loopback tracker publisher only on the loopback practice route", async () => {
    const extension = "https://initiative-tracker.owlbear.rodeo";
    const fixture = "http://127.0.0.1:4329";
    const publicLab = directives(await get("https://board.test/dev/gizmos/?owlbear"));
    expect(publicLab.get("frame-src")).toEqual([extension]);
    expect(publicLab.get("connect-src")).toContain(extension);
    expect(publicLab.get("connect-src")).not.toContain(fixture);
    const localLab = directives(await get("http://127.0.0.1/dev/gizmos/?owlbear"));
    expect(localLab.get("frame-src")).toEqual([extension, fixture]);
    const board = directives(await get("https://board.test/b/AbC123xyz789?owlbear"));
    expect(board.get("frame-src")).not.toContain(fixture);
    expect(board.get("connect-src")).toContain(extension);
  });

  it("opens its socket in plain text where the page is plain text", async () => {
    const policy = directives(await get("http://localhost:8788/b/AbC123xyz789"));

    expect(policy.get("connect-src")).toContain("ws://localhost:8788");
  });

  it("leaves with the hardening headers", async () => {
    const { headers } = await get("https://board.test/b/AbC123xyz789");

    expect({
      coop: headers.get("Cross-Origin-Opener-Policy"),
      frame: headers.get("X-Frame-Options"),
      hsts: headers.get("Strict-Transport-Security"),
      permissions: headers.get("Permissions-Policy"),
      referrer: headers.get("Referrer-Policy"),
      sniff: headers.get("X-Content-Type-Options"),
    }).toEqual({
      coop: "same-origin",
      frame: "DENY",
      hsts: "max-age=31536000; includeSubDomains",
      permissions:
        "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()",
      referrer: "no-referrer",
      sniff: "nosniff",
    });
  });

  it.each(["/b/", "/b/not-a-code!", "/b/AbC/extra", "/elsewhere"])(
    "is not served at %s",
    async (path) => {
      expect((await get(`https://board.test${path}`)).status).toBe(404);
    },
  );

  it("refuses anything but reading", async () => {
    const response = await get("https://board.test/b/AbC123xyz789", { method: "POST" });

    expect(response.status).toBe(405);
  });

  it("sends a person at the bare name to the host", async () => {
    const response = await get("https://board.test/");

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("http://localhost:8000/");
  });

  it("sends them to the host's own page for it when one is configured", async () => {
    const response = await handle(new Request("https://board.test/", { redirect: "manual" }), {
      ...(env as unknown as Env),
      HOME_URL: "http://localhost:8000/boards/",
    });

    expect(response.headers.get("Location")).toBe("http://localhost:8000/boards/");
  });
});

describe("the built files", () => {
  it("are cached for good when their names carry a hash", async () => {
    const response = await get("https://board.test/assets/app-fixture.js");

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  // What the text engines load: WebAssembly, which a browser compiles
  // while it arrives only with its own type; language data, gzipped, which
  // must arrive as the gzip file it is, not unpacked by the way; models.
  it.each([
    ["/assets/ocr/ort-fixture.wasm", "application/wasm"],
    ["/assets/ocr/tessdata-fixture/pol.traineddata.gz", "application/gzip"],
    ["/assets/ocr/detector-fixture.onnx", null],
  ])("serve the text engines' %s for good", async (path, type) => {
    const response = await get(`https://board.test${path}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("Content-Encoding")).toBeNull();
    if (type !== null) expect(response.headers.get("Content-Type")).toBe(type);
    expect(directives(response).get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it("include the manifest, under the same policy", async () => {
    const response = await get("https://board.test/manifest.webmanifest");

    expect(response.status).toBe(200);
    expect(directives(response).get("default-src")).toEqual(["'none'"]);
  });

  it("put the policy on index.html fetched by its own name", async () => {
    const response = await get("https://board.test/index.html");

    expect(directives(response).get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });
});

describe("standalone board list HTML", () => {
  it("renders private links for their owner and sign-in for visitors", async () => {
    const owner = new Browser();
    await owner.signIn("List owner");
    const board = await owner.createBoard("A <private> table");
    const response = await owner.fetch("/boards");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const html = await response.text();
    expect(html).toContain(`href="/b/${board.shareCode}"`);
    expect(html).toContain("A &lt;private&gt; table");
    expect(html).not.toContain("A <private> table");
    const guest = await (await new Browser().fetch("/boards")).text();
    expect(guest).toContain('href="/auth/sign-in?return=/boards"');
    expect(guest).not.toContain(board.shareCode);
    const english = (browser: Browser) =>
      browser.fetch("/boards?lang=en").then((page) => page.text());
    expect(await english(owner)).toContain("<title>Your boards · ");
    expect(await english(new Browser())).not.toContain("Your boards ·");
  });
});

describe("the standalone page before the client runs", () => {
  const page = async (browser: Browser, path: string, init: RequestInit = {}) =>
    (await browser.fetch(path, init)).text();
  const PRERENDER = "<div data-board-prerender>";
  const EDITOR_STYLES = '<link rel="stylesheet" href="/assets/board-fixture.css"';

  it("shows the public board's interface, with the way to sign in", async () => {
    const html = await page(new Browser(), "/");

    expect(html).toContain(PRERENDER);
    expect(html).toContain(
      '<a data-public-board-account href="/auth/sign-in?return=/boards">Sign in</a>',
    );
    expect(html).toContain("<section data-landing-preview>");
    expect(html).toContain(EDITOR_STYLES);
    expect(html).toContain("/assets/handwriting-fixture.woff2");
    expect(html).not.toContain("<template");
    expect(html).not.toContain("data-prerender-share");
    expect(html).not.toContain("/assets/front-fixture.js");
  });

  it("links a member of the public board to their boards", async () => {
    const member = new Browser();
    await member.signIn("Landing member");

    expect(await page(member, "/")).toContain(
      '<a data-public-board-account href="/boards">My boards</a>',
    );
  });

  it("shows a private board's interface to its member, in the language asked for", async () => {
    const owner = new Browser();
    await owner.signIn("Prerender owner");
    const { shareCode } = await owner.createBoard("Prerendered table");

    const polish = await page(owner, `/b/${shareCode}`, { headers: { "Accept-Language": "pl" } });
    expect(polish).toContain("<button data-prerender-share>Udostępnij</button>");
    expect(polish).toContain(EDITOR_STYLES);
    expect(polish).not.toContain("<template");
    expect(polish).not.toContain("data-public-board-account");
    expect(polish).not.toContain("/assets/handwriting-fixture.woff2");
    expect(await page(owner, `/b/${shareCode}?lang=en`)).toContain(
      "<button data-prerender-share>Share</button>",
    );
  });

  it("keeps the interface from a guest until they have given a name", async () => {
    const owner = new Browser();
    await owner.signIn("Name form owner");
    const { shareCode } = await owner.createBoard("Named guests only");
    const guest = new Browser();

    const first = await page(guest, `/b/${shareCode}`);
    expect(first).not.toContain("data-board-prerender");
    expect(first).toContain(EDITOR_STYLES);
    expect(first).not.toContain("<template");

    const named = await guest.bootstrap(shareCode, { name: "Named guest" });
    expect(named.status).toBe(200);
    expect(await page(guest, `/b/${shareCode}`)).toContain(PRERENDER);
  });

  it("shows no board interface where there is no board", async () => {
    const member = new Browser();
    await member.signIn("Lost member");

    expect(await page(member, "/b/NoSuchBoard1")).not.toContain("data-board-prerender");
  });

  it("gives the board list its own scripts, and the editor's to warm on intent", async () => {
    const member = new Browser();
    await member.signIn("List member");
    const html = await page(member, "/boards");

    expect(html).toContain('<link rel="modulepreload" href="/assets/front-fixture.js"');
    expect(html).not.toContain('<template data-for="boards assistants"');
    expect(html).toMatch(
      /<template data-for="landing board" data-board-preloads\s*><link rel="stylesheet"/u,
    );
    expect(html).not.toContain("data-board-prerender");
    expect(html).not.toContain("data-landing-preview");
    expect(html).not.toContain("/assets/handwriting-fixture.woff2");
  });
});

describe("showing a standalone board inside another site", () => {
  const framing = async (path: string) => {
    const response = await new Browser().fetch(path);
    return {
      ancestors: directives(response).get("frame-ancestors"),
      legacy: response.headers.get("X-Frame-Options"),
    };
  };

  it("lets any site frame a board", async () => {
    const owner = new Browser();
    await owner.signIn("Framing owner");
    const { shareCode } = await owner.createBoard("Framed table");

    expect(await framing(`/b/${shareCode}`)).toEqual({ ancestors: ["*"], legacy: null });
  });

  it.each(["/", "/boards", "/assistants", "/docs", "/manifest.webmanifest"])(
    "lets no site frame %s",
    async (path) => {
      expect(await framing(path)).toEqual({ ancestors: ["'none'"], legacy: "DENY" });
    },
  );
});

describe("standalone link previews", () => {
  const config = { ...standaloneEnv, DISPLAY_NAME: "Little Table" };

  it("describes the public board without running the client", async () => {
    const response = await new Browser().fetch("/?lang=en&utm_source=share", {}, config);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
    const html = await response.text();
    expect(html).toContain('<meta property="og:title" content="Little Table">');
    expect(html).toContain(
      '<meta property="og:description" content="Draw maps, roll dice, and play tabletop games together on a shared whiteboard.">',
    );
    expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/open-graph.png">`);
    expect(html).toContain(`<meta property="og:url" content="${ORIGIN}/">`);
  });

  it("uses the shared board's escaped title and the same image for a guest", async () => {
    const owner = new Browser();
    await owner.signIn("Preview test owner");
    const board = await owner.createBoard('Keep & "Guests" <Map>');
    const guest = new Browser();
    const share = await guest.fetch(`/b/${board.shareCode}/?lang=pl`, {}, config);
    const html = await share.text();
    const title = "Keep &amp; &quot;Guests&quot; &lt;Map&gt;";
    expect(html).toContain(`<meta property="og:title" content="${title} · Little Table">`);
    expect(html).toContain(
      `<meta property="og:description" content="Join ${title} on Little Table.`,
    );
    expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/open-graph.png">`);
    expect(html).toContain(`<meta property="og:url" content="${ORIGIN}/b/${board.shareCode}">`);
    expect(html).not.toContain("<Map>");
    expect(html).not.toContain("Preview test owner");

    const accountLink = await guest.fetch(`/b/${board.id}`, {}, config);
    const unshared = await accountLink.text();
    expect(unshared).toContain('<meta property="og:title" content="Little Table">');
    expect(unshared).not.toContain(title);
  });
});

describe("the board's other names", () => {
  const withRoot = (rootDomain: string, url: string) =>
    handle(new Request(url, { redirect: "manual" }), {
      ...(env as unknown as Env),
      ALIAS_HOSTS: ["vtt", "tabletop", "table"].map((label) => `${label}.${rootDomain}`).join(","),
      PRIMARY_HOST: `board.${rootDomain}`,
    });

  it.each(["vtt", "tabletop", "table"])(
    "%s moves to the board's own host, path and query kept",
    async (label) => {
      const response = await withRoot(
        "example.org",
        `https://${label}.example.org/b/AbC123xyz789?lang=pl`,
      );

      expect(response.status).toBe(308);
      expect(response.headers.get("Location")).toBe(
        "https://board.example.org/b/AbC123xyz789?lang=pl",
      );
    },
  );

  it("serves no API on an alias", async () => {
    const response = await withRoot("example.org", "https://vtt.example.org/rooms/b1/rolls");

    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe("https://board.example.org/rooms/b1/rolls");
  });

  it("does not move the board's own host", async () => {
    const response = await withRoot("example.org", "https://board.example.org/b/AbC123xyz789");

    expect(response.status).toBe(200);
  });

  it("serves an unknown host as it is, as on a workers.dev preview", async () => {
    const response = await withRoot(
      "example.org",
      "https://tabletop-pr-7.example.workers.dev/b/AbC123xyz789",
    );

    expect(response.status).toBe(200);
  });

  it("moves nothing without a primary host", async () => {
    expect(testEnv.PRIMARY_HOST).toBeUndefined();
    const response = await get("https://vtt.example.org/b/AbC123xyz789");

    expect(response.status).toBe(200);
  });
});
