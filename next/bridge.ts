import type { AsyncLocalStorage } from "node:async_hooks";

import type { FrontPage, FrontView } from "../client/src/front-page";

/** What the Worker hands each page render: the request's own data, loaded on demand. */
export type PageBridge = {
  assistants: boolean;
  board: (shareCode: string) => Promise<{ hasThumbnail: boolean; title: string } | null>;
  displayName: string;
  frontPage: (view: FrontView) => Promise<FrontPage | "signed-out">;
  signedIn: () => Promise<boolean>;
};

declare global {
  var __tabletopPages: AsyncLocalStorage<PageBridge> | undefined;
}

export function pageBridge() {
  const bridge = globalThis.__tabletopPages?.getStore();
  if (bridge === undefined) throw new Error("tabletop: a page rendered outside the Worker");
  return bridge;
}
