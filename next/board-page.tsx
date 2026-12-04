"use client";

import { useSyncExternalStore } from "react";

import { BoardApp, type Mount } from "../client/src/board";
import { type Door, knock } from "../client/src/bootstrap";
import { COPY, fill } from "../client/src/copy";
import { LANDING_COPY } from "../client/src/front-copy";
import { pickLanguage } from "../client/src/language";
import { settings } from "./settings";

export function LandingPreview() {
  return (
    <section aria-label={LANDING_COPY.publicBoard} data-landing-preview data-prerendered lang="en">
      {LANDING_COPY.publicStory.map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}
      <footer>{LANDING_COPY.publicExpiry}</footer>
    </section>
  );
}

let mounted: Mount | undefined;

// WARNING: Keep the bootstrap request and editor download concurrent to avoid delaying the canvas.
function mountOnce(isPublic: boolean) {
  if (mounted !== undefined) return mounted;
  const preferred = pickLanguage(settings.language);
  const language = isPublic ? "en" : preferred;
  const copy = COPY[language];
  document.documentElement.lang = language;
  const shareCode = encodeURIComponent(location.pathname.split("/")[2] ?? "");
  const door: Door = {
    bootstrapUrl: isPublic ? "/api/public-board/bootstrap" : `/api/b/${shareCode}/bootstrap`,
    credentials: "same-origin",
  };
  if (isPublic) {
    const classes = document.documentElement.classList;
    const font = '15px "Landing handwriting"';
    if (!document.fonts.check(font)) {
      const reveal = () => classes.remove("loading-handwriting");
      classes.add("loading-handwriting");
      void document.fonts.load(font).then(reveal, reveal);
    }
  }
  mounted = {
    copy,
    door,
    fallbackExit: { href: "/", label: fill(copy.backTo, { home: settings.name }) },
    feedback: true,
    first: knock(door),
    landing: isPublic ? { copy: LANDING_COPY } : undefined,
    language,
    licenseKey: settings.licenseKey,
  };
  return mounted;
}

function subscribe(notify: () => void) {
  addEventListener("pageshow", notify);
  return () => removeEventListener("pageshow", notify);
}

export function BoardPage({ isPublic }: { isPublic: boolean }) {
  // WARNING: tldraw needs the browser, so the server and the hydrating render show only the preview.
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <div className="fixed inset-0" data-board-root>
      {inBrowser ? <BoardApp {...mountOnce(isPublic)} /> : isPublic && <LandingPreview />}
    </div>
  );
}
