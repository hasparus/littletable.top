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
} & ({ mode: "setup"; returnTo: string } | { mode: "edit"; username: string | null });

function UsernameForm({ copy, name, page }: { copy: FrontCopy; name: string; page: ProfilePage }) {
  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "invalid" | "failed">("idle");
  const setup = page.mode === "setup";
  const username = draft ?? savedUsername ?? (setup ? "" : (page.username ?? ""));
  const account = savedUsername === null ? page.account : { ...page.account, name: savedUsername };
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
      if (setup) {
        location.assign(page.returnTo);
        return;
      }
      // WARNING: SAFETY: The profile endpoint returns the normalized username on a successful save.
      const saved = (await response.json()) as { username: string };
      setSavedUsername(saved.username);
      setDraft(null);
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
      <FrontMain title={setup ? copy.chooseUsername : copy.profile}>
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
              setDraft(event.target.value);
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
              {status === "saving" ? copy.saving : setup ? copy.continue : copy.save}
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
