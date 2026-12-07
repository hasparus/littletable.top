import { type FormEvent, useState } from "react";

import type { FrontCopy } from "./front-copy";

import { MAX_NAME_LENGTH } from "../../src/limits";
import {
  type Account,
  FrontFailed,
  FrontHeader,
  FrontMain,
  NAV_LINK,
  useApi,
} from "./front-layout";
import { useHydrated } from "./use-hydrated";

export type ProfilePage = {
  account: Account;
  csrf: string;
  returnTo: string | null;
  username: string | null;
};

function UsernameForm({ copy, name, page }: { copy: FrontCopy; name: string; page: ProfilePage }) {
  const [account, setAccount] = useState(page.account);
  const [username, setUsername] = useState(page.username ?? "");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "invalid" | "failed">("idle");
  const post = useApi(page.csrf);
  const hydrated = useHydrated();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("saving");
    try {
      const response = await post("/api/profile", { username });
      if (!response.ok) {
        setStatus(response.status === 422 ? "invalid" : "failed");
        return;
      }
      if (page.returnTo !== null) {
        location.assign(page.returnTo);
        return;
      }
      // WARNING: SAFETY: The profile endpoint returns the normalized username on a successful save.
      const saved = (await response.json()) as { username: string };
      setUsername(saved.username);
      setAccount({ ...account, name: saved.username });
      setStatus("saved");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <>
      <FrontHeader
        account={account}
        copy={copy}
        name={name}
        nav={
          <a className={NAV_LINK} href="/boards">
            {copy.yourBoards}
          </a>
        }
        post={post}
      />
      <FrontMain
        title={
          page.returnTo !== null && page.username === null ? copy.chooseUsername : copy.profile
        }
      >
        <form className="mt-6 max-w-sm" onSubmit={(event) => void save(event)}>
          <label className="block text-sm font-medium" htmlFor="profile-username">
            {copy.username}
          </label>
          <p className="mt-1 mb-2 text-sm text-foreground-secondary" id="profile-username-hint">
            {copy.usernameHelp}
          </p>
          <input
            aria-describedby="profile-username-hint"
            aria-invalid={status === "invalid" || undefined}
            autoComplete="off"
            className="block min-h-11 w-full rounded-xl border border-border bg-bg-secondary px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-border-focus"
            disabled={status === "saving"}
            id="profile-username"
            maxLength={MAX_NAME_LENGTH}
            onChange={(event) => {
              setUsername(event.target.value);
              setStatus("idle");
            }}
            required
            value={username}
          />
          {(status === "invalid" || status === "failed") && (
            <p className="mt-2 text-sm text-danger-text" role="alert">
              {status === "invalid" ? copy.usernameInvalid : copy.actionFailed}
            </p>
          )}
          <div className="mt-4 flex items-center gap-3">
            <button
              className="btn btn-primary min-h-11"
              disabled={!hydrated || status === "saving"}
              type="submit"
            >
              {status === "saving"
                ? copy.saving
                : page.returnTo === null
                  ? copy.save
                  : copy.continue}
            </button>
            <p className="text-sm text-foreground-secondary" role="status">
              {status === "saved" ? copy.saved : ""}
            </p>
          </div>
        </form>
      </FrontMain>
    </>
  );
}

export function Profile({
  copy,
  initialPage,
  name,
}: {
  copy: FrontCopy;
  initialPage: "failed" | ProfilePage;
  name: string;
}) {
  if (initialPage === "failed") return <FrontFailed copy={copy} />;
  return <UsernameForm copy={copy} name={name} page={initialPage} />;
}
