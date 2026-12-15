import type { BoardPage } from "./front";
import type { AssistantsPage } from "./front-assistants";
import type { ProfilePage } from "./front-profile";

/** The standalone account pages, by path. */
export const FRONT_VIEWS = {
  "/assistants": "assistants",
  "/boards": "boards",
  "/profile": "profile",
} as const;
export type FrontView = (typeof FRONT_VIEWS)[keyof typeof FRONT_VIEWS];

const isFrontPath = (pathname: string): pathname is keyof typeof FRONT_VIEWS =>
  Object.hasOwn(FRONT_VIEWS, pathname);

/** Which front page serves `pathname`, if any. */
export function frontView(pathname: string) {
  return isFrontPath(pathname) ? FRONT_VIEWS[pathname] : null;
}

/** A front page as the client knows it: its data, or why there is none. */
export type Loaded<Page> = "failed" | "signed-out" | Page;

/** What the Worker renders and serializes for hydration, per view. */
export type FrontPage =
  | { failed: boolean; initialPage: Loaded<BoardPage>; view: "boards" }
  | { initialPage: "failed" | AssistantsPage; view: "assistants" }
  | { initialPage: "failed" | ProfilePage; view: "profile" };

export const ASSISTANTS_SIGN_IN = "/auth/sign-in?return=/assistants";
export const BOARDS_SIGN_IN = "/auth/sign-in?return=/boards";
export const PROFILE_SIGN_IN = "/auth/sign-in?return=/profile";

export type AssistantAccess = "off" | "read" | "write";

/** A board the account owns or manages, and the access one client has to it. */
export type AssistantBoard = {
  access: AssistantAccess;
  hasThumbnail: boolean;
  id: string;
  role: "owner" | "manager";
  shareCode: string;
  title: string;
};

async function load<Page>(path: string) {
  try {
    const response = await fetch(path);
    if (response.status === 401) return "signed-out" as const;
    if (!response.ok) return "failed" as const;
    // WARNING: SAFETY: The Worker answers this path with the page it renders for hydration.
    const page = (await response.json()) as Page;
    return page;
  } catch {
    return "failed" as const;
  }
}

/** Loads a front page's data when the Worker did not render it, as under the Vite dev server. */
export async function loadFront(view: FrontView) {
  if (view === "assistants") {
    const initialPage = await load<AssistantsPage>("/api/assistants");
    if (initialPage === "signed-out") return initialPage;
    const page: FrontPage = { initialPage, view };
    return page;
  }
  if (view === "profile") {
    const initialPage = await load<ProfilePage>(`/api/profile${location.search}`);
    if (initialPage === "signed-out") return initialPage;
    const page: FrontPage = { initialPage, view };
    return page;
  }
  const page: FrontPage = {
    failed: new URL(location.href).searchParams.get("sign-in") === "failed",
    initialPage: await load<BoardPage>("/api/boards"),
    view,
  };
  return page;
}

/** Reloads the board list after an action on one of its boards. */
export const loadBoards = () => load<BoardPage>("/api/boards");
