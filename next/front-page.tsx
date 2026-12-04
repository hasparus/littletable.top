import type { Metadata } from "next";

import { redirect } from "next/navigation";
import { cache, Suspense } from "react";

import type { FrontView } from "../client/src/front-page";

import { FRONT_COPY, FRONT_TITLES } from "../client/src/front-copy";
import { ASSISTANTS_SIGN_IN } from "../client/src/front-page";
import { FRONT_SHELLS } from "../client/src/front-skeleton";
import { pageBridge } from "./bridge";
import { FrontClient } from "./front-client";
import { requestLocale } from "./request";

const load = cache((view: FrontView) => pageBridge().frontPage(view));

export async function frontMetadata(view: FrontView) {
  const { displayName } = pageBridge();
  const copy = FRONT_COPY[await requestLocale()];
  return { title: `${copy[FRONT_TITLES[view]]} · ${displayName}` } satisfies Metadata;
}

async function Loaded({ view }: { view: FrontView }) {
  const page = await load(view);
  if (page === "signed-out") redirect(ASSISTANTS_SIGN_IN);
  return <FrontClient locale={await requestLocale()} name={pageBridge().displayName} page={page} />;
}

/** The page's frame goes out at once; its data follows in the same response. */
export function FrontPage({ view }: { view: FrontView }) {
  return (
    <div className="fixed inset-0 overflow-y-auto bg-background" data-board-root>
      <Suspense fallback={<div dangerouslySetInnerHTML={{ __html: FRONT_SHELLS[view] }} />}>
        <Loaded view={view} />
      </Suspense>
    </div>
  );
}
