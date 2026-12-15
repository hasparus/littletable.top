import { type ReactNode, useCallback } from "react";

import type { FrontCopy } from "./front-copy";
import type { FrontView } from "./front-page";

import { Avatar } from "./avatar";
import { colorFor } from "./colors";
import { fill } from "./copy";
import { FrontMenu, MENU_BUTTON } from "./front-menu";
import { Icon, TableMark } from "./icons";

export type Account = { avatar: string | null; id: string; name: string };
type RequestBody = Record<string, string>;
export type Post = (path: string, body?: RequestBody) => Promise<Response>;

const NAV_LINK =
  "flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-border-focus";

export function useApi(csrf: string | null) {
  return useCallback(
    (path: string, body: RequestBody = {}) =>
      fetch(path, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf ?? "" },
        keepalive: true,
        method: "POST",
      }),
    [csrf],
  );
}

export function FrontFailed({ copy }: { copy: FrontCopy }) {
  return (
    <p className="p-6 text-danger-text" role="alert">
      {copy.actionFailed}
    </p>
  );
}

export function FrontHeader({
  account,
  copy,
  name,
  post,
  view,
}: {
  account: Account;
  copy: FrontCopy;
  name: string;
  post: Post;
  view: FrontView;
}) {
  const signOut = async () => {
    const response = await post("/auth/sign-out");
    // WARNING: SAFETY: Sign-out answers with its redirect; a failed parse falls back to home.
    const { redirect } = (await response.json().catch(() => ({ redirect: "/" }))) as {
      redirect: string;
    };
    location.assign(redirect);
  };
  const accountLabel = fill(copy.signedInAs, { name: account.name });
  return (
    <header className="border-b border-border pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-2 px-4 sm:min-h-16 sm:px-6 lg:px-10">
        <div className="flex min-w-0 items-center gap-1.5 font-[748] tracking-tight lowercase">
          <TableMark className="size-5 shrink-0 sm:size-6" />
          <span className="wrap-anywhere">{name}</span>
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          {view === "boards" ? (
            <a className={NAV_LINK} href="/">
              {copy.publicBoardLink}
              <Icon className="hidden size-3.5 sm:block" name="ArrowUpRight" />
            </a>
          ) : (
            <a className={NAV_LINK} href="/boards">
              {copy.yourBoards}
            </a>
          )}
          <FrontMenu
            label={accountLabel}
            trigger={
              <Avatar
                color={colorFor(`a:${account.id}`)}
                name={account.name}
                src={account.avatar}
              />
            }
          >
            <p className="px-3 py-2 text-sm wrap-anywhere text-foreground-muted">{accountLabel}</p>
            {(["profile", "assistants"] as const).map((page) => (
              <a
                aria-current={view === page ? "page" : undefined}
                className={`${MENU_BUTTON} aria-[current=page]:bg-bg-tertiary aria-[current=page]:font-semibold`}
                href={`/${page}`}
                key={page}
              >
                {copy[page]}
              </a>
            ))}
            <button className={MENU_BUTTON} onClick={() => void signOut()} type="button">
              {copy.signOut}
            </button>
          </FrontMenu>
        </div>
      </div>
    </header>
  );
}

const REPOSITORY = "https://github.com/hasparus/littletable.top";
const FOOTER_LINK =
  "flex min-h-11 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-border-focus";

/** The front pages' last row: the mark, the source code, the docs, and the board list. */
export function FrontFooter({ copy, current }: { copy: FrontCopy; current: boolean }) {
  return (
    <footer className="border-t border-border pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-6xl items-center gap-x-4 px-4 py-2 text-sm text-foreground-muted sm:px-6 lg:px-10">
        <TableMark className="size-5 shrink-0" />
        <ul className="flex flex-wrap items-center gap-x-4">
          <li>
            <a className={FOOTER_LINK} href={REPOSITORY}>
              {copy.github}
            </a>
          </li>
          <li>
            <a className={FOOTER_LINK} href="/docs">
              {copy.docs}
            </a>
          </li>
          <li>
            <a aria-current={current ? "page" : undefined} className={FOOTER_LINK} href="/boards">
              {copy.yourBoards}
            </a>
          </li>
        </ul>
      </div>
    </footer>
  );
}

export function FrontMain({
  actions,
  children,
  intro,
  title,
}: {
  actions?: ReactNode;
  children: ReactNode;
  intro?: string;
  title: string;
}) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-5 pb-16 sm:px-6 sm:pt-6 lg:px-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {actions !== undefined && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {intro !== undefined && <p className="mt-2 max-w-prose text-foreground-secondary">{intro}</p>}
      {children}
    </main>
  );
}
