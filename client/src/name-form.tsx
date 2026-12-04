import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { Copy } from "./copy";

import { dropPrerender } from "./prerender";

const MAX_NAME_LENGTH = 40;

export function NameForm({
  copy,
  error,
  onSubmit,
}: {
  copy: Copy;
  error: string | null;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // WARNING: The name form takes the whole screen in place of the board. The prerendered interface must not stay over it.
  useLayoutEffect(dropPrerender, []);
  useEffect(() => field.current?.focus(), []);
  return (
    <div className="fixed inset-0 grid place-items-center overflow-y-auto bg-background px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <form
        className="w-full max-w-sm rounded-2xl bg-bg-secondary p-5 shadow-card ring-1 ring-border"
        onSubmit={async (event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (trimmed.length === 0) return;
          setBusy(true);
          await onSubmit(trimmed);
          setBusy(false);
        }}
      >
        <label className="block text-base font-semibold text-foreground" htmlFor="board-guest-name">
          {copy.yourName}
        </label>
        <p className="mt-1 text-sm text-foreground-secondary" id="board-guest-name-help">
          {copy.nameHelp}
        </p>
        <input
          aria-describedby={
            error === null
              ? "board-guest-name-help"
              : "board-guest-name-help board-guest-name-error"
          }
          aria-invalid={error !== null}
          autoComplete="nickname"
          className="mt-3 block h-12 w-full rounded-lg border border-border bg-bg-secondary px-3 text-base text-foreground focus:border-primary focus:outline-none"
          enterKeyHint="go"
          id="board-guest-name"
          maxLength={MAX_NAME_LENGTH}
          onChange={(event) => setName(event.target.value)}
          ref={field}
          required
          value={name}
        />
        {error !== null && (
          <p className="mt-2 text-sm text-danger-text" id="board-guest-name-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="btn btn-primary btn-join mt-4 min-h-12 w-full"
          disabled={busy || name.trim().length === 0}
          type="submit"
        >
          {copy.join}
        </button>
      </form>
    </div>
  );
}
