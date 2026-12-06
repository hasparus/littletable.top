import "./app.css";
import "virtual:tabletop-brand.css";
import type { ClientSettings, Language } from "../settings";

import { type Door, knock } from "./bootstrap";
import { COPY, fill } from "./copy";
import { framed } from "./framed";
import { FRONT_COPY, LANDING_COPY } from "./front-copy";
import { frontView } from "./front-page";
import { landingPreview } from "./landing-preview";
import { dropPrerender, preparePrerender } from "./prerender";

declare const __TABLETOP__: ClientSettings;
const settings = __TABLETOP__;

const LANGUAGE_KEY = "board.language";
const isLanguage = (value: string | null): value is Language => value === "en" || value === "pl";

// WARNING: Strip the language query so shared links do not carry the sender's preference.
function pickLanguage(): Language {
  const url = new URL(location.href);
  const asked = url.searchParams.get("lang");
  if (isLanguage(asked)) {
    url.searchParams.delete("lang");
    history.replaceState(history.state, "", url);
    try {
      sessionStorage.setItem(LANGUAGE_KEY, asked);
    } catch {
      // WARNING: When sessionStorage is unavailable, the language query applies to this load only.
    }
    return asked;
  }
  let kept: string | null = null;
  try {
    kept = sessionStorage.getItem(LANGUAGE_KEY);
  } catch {
    kept = null;
  }
  if (isLanguage(kept)) return kept;
  for (const tag of navigator.languages) {
    const primary = tag.split("-")[0]!.toLowerCase();
    if (isLanguage(primary)) return primary;
  }
  return settings.language;
}

const isPublic = settings.hosted === null && location.pathname === "/";
const preferredLanguage = pickLanguage();
const language = isPublic ? "en" : preferredLanguage;
const copy = COPY[language];
document.documentElement.lang = language;
// WARNING: The board cannot read the host’s storage across origins. Use the device theme instead.
const dark = matchMedia("(prefers-color-scheme: dark)").matches;
if (dark) document.documentElement.classList.add("dark");
preparePrerender({ dark, share: copy.share });

const root = document.querySelector<HTMLElement>("[data-board-root]")!;
function warmBoardLinks() {
  const hints = document.querySelector<HTMLTemplateElement>("template[data-board-preloads]");
  if (!hints) return;
  const listeners = new AbortController();
  const warm = (event: Event) => {
    if (!(event.target instanceof Element) || !event.target.closest('a[href^="/b/"]')) return;
    listeners.abort();
    for (const asset of hints.content.querySelectorAll<HTMLLinkElement>("link")) {
      // WARNING: A stylesheet would restyle the board list. Fetch it without applying it.
      if (asset.rel === "stylesheet") {
        asset.rel = "preload";
        asset.as = "style";
      }
      asset.fetchPriority = "low";
      document.head.append(asset);
    }
    hints.remove();
  };
  root.addEventListener("pointerover", warm, { signal: listeners.signal });
  root.addEventListener("focusin", warm, { signal: listeners.signal });
}

// WARNING: Only board pages may be framed. A link followed inside the frame would show a refused page, so links open a new tab.
if (framed) {
  const base = document.createElement("base");
  base.target = "_blank";
  document.head.append(base);
}

async function mount(): Promise<void> {
  if (/^\/dev\/gizmos\/?$/.test(location.pathname)) {
    const { mountGizmoPlayground } = await import("./gizmo-playground");
    mountGizmoPlayground(root, language, settings.licenseKey);
    return;
  }
  const view = frontView(location.pathname);
  if (settings.hosted === null && view !== null) {
    if (view === "boards") warmBoardLinks();
    const { mountFront } = await import("./mount-front");
    await mountFront(root, {
      copy: FRONT_COPY[language],
      locale: language,
      name: settings.name,
      view,
    });
    return;
  }
  const landing = isPublic ? { copy: LANDING_COPY } : undefined;
  const shareCode = encodeURIComponent(location.pathname.split("/")[2] ?? "");
  const door: Door =
    settings.hosted === null
      ? {
          bootstrapUrl: isPublic ? "/api/public-board/bootstrap" : `/api/b/${shareCode}/bootstrap`,
          credentials: "same-origin",
        }
      : {
          bootstrapUrl: settings.hosted.bootstrapUrl.replace("{code}", shareCode),
          credentials: "include",
        };
  const fallbackExit =
    settings.hosted === null
      ? { href: "/", label: fill(copy.backTo, { home: settings.name }) }
      : { href: settings.hosted.exitUrl, label: copy.backToMain };

  // WARNING: Keep the bootstrap request and editor download concurrent to avoid delaying the canvas.
  const first = knock(door);
  if (landing) {
    const classes = document.documentElement.classList;
    const font = '15px "Landing handwriting"';
    if (!document.fonts.check(font)) {
      const reveal = () => classes.remove("loading-handwriting");
      classes.add("loading-handwriting");
      void document.fonts.load(font).then(reveal, reveal);
    }
    if (root.querySelector("[data-landing-preview]") === null) {
      root.replaceChildren(landingPreview(landing.copy));
    }
  }
  // WARNING: Without the editor nothing replaces the prerendered interface, which would look like a board that ignores every tap.
  let board: typeof import("./board");
  try {
    board = await import("./board");
  } catch (error) {
    dropPrerender();
    throw error;
  }
  board.mountBoard(root, {
    copy,
    door,
    fallbackExit,
    feedback: settings.mode === "standalone",
    first,
    landing,
    language,
    licenseKey: settings.licenseKey,
  });
}

await mount();
