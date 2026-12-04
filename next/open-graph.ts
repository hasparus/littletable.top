import type { Metadata } from "next";

import { pageBridge } from "./bridge";
import { requestUrl } from "./request";

const WEBSITE_DESCRIPTION =
  "Draw maps, roll dice, and play tabletop games together on a shared whiteboard.";

/** Link preview crawlers need this in the HTML before client JavaScript runs. */
export async function openGraph(shareCode?: string) {
  const { board: find, displayName } = pageBridge();
  const url = await requestUrl();
  const board = shareCode === undefined ? null : await find(shareCode);
  const title = board === null ? displayName : `${board.title} · ${displayName}`;
  const description =
    board === null
      ? WEBSITE_DESCRIPTION
      : `Join ${board.title} on ${displayName}. ${WEBSITE_DESCRIPTION}`;
  const illustrated = board?.hasThumbnail === true;
  return {
    description,
    openGraph: {
      description,
      images: {
        alt: illustrated
          ? `Little Table board: ${board.title}`
          : "Little Table logo and tabletop dice",
        height: 630,
        type: "image/png",
        url: new URL(illustrated ? `/b/${shareCode}/preview.png` : "/open-graph.png", url).href,
        width: 1200,
      },
      siteName: displayName,
      title,
      type: "website",
      url: new URL(url.pathname.replace(/\/$/u, "") || "/", url).href,
    },
    title,
  } satisfies Metadata;
}
