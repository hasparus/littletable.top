import { useEffect, useId, useRef, useState } from "react";

import type { Copy } from "./copy";

import { type GizmoSubmission, normalizeGizmoLink } from "../../src/gizmo-packages";
import { type Extension, manifestUrl } from "../../src/owlbear-installation";
import { useGizmoUi } from "./gizmo-ui";
import { type InstallExtension, reviewExtension } from "./owlbear-extension";
import { weatherManifest } from "./owlbear-weather";

async function sendForReview(url: string) {
  try {
    const result = await fetch("/api/gizmo-submissions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(15_000),
    });
    const receipt: GizmoSubmission | null = result.ok ? await result.json() : null;
    return { status: result.status, receipt };
  } catch {
    return { status: 0, receipt: null };
  }
}

async function publicReview(url: string, copy: Copy) {
  const { receipt, status } = await sendForReview(url);
  if (!receipt)
    return {
      text:
        status === 429
          ? copy.tooManyTries
          : status === 404
            ? copy.gizmoRevisionMissing
            : copy.gizmoSubmissionFailed,
      error: true,
    };
  if (receipt.status === "confirm")
    return {
      text: copy.gizmoConfirmHelp,
      link: { label: copy.gizmoConfirmGitHub, url: receipt.url },
    };
  if (receipt.status === "listed") return { text: copy.gizmoAlreadyListed, clear: true };
  return {
    text: copy.gizmoSubmitted,
    link: { label: copy.gizmoTrackReview, url: receipt.url },
    clear: true,
  };
}
function ExtensionReview({
  entry,
  change,
  disabled,
}: {
  entry: Extension;
  change: (entry: Extension) => void;
  disabled: boolean;
}) {
  const { copy } = useGizmoUi();
  const { access } = entry;
  const fieldset = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    fieldset.current?.closest("form")?.scrollIntoView({ block: "nearest" });
  }, [access.scene]);
  function option(key: keyof Extension["access"], label: string) {
    return (
      <label>
        <input
          type="checkbox"
          checked={access[key]}
          onChange={(event) => {
            const { checked } = event.currentTarget;
            change({
              ...entry,
              access: {
                ...access,
                [key]: checked,
                ...(key === "scene" && !checked && { edit: false, delete: false }),
              },
            });
          }}
        />
        {label}
      </label>
    );
  }
  return (
    <fieldset ref={fieldset} disabled={disabled} data-extension-review>
      <legend>{entry.name}</legend>
      <strong>{new URL(entry.source).host}</strong>
      <p>{copy.extensionTrust}</p>
      {entry.source === weatherManifest && <p>{copy.extensionWeather}</p>}
      {entry.background && option("background", copy.extensionBackground)}
      <details>
        <summary>
          {copy.extensionAccess} (
          {Object.entries(access).filter(([key, value]) => key !== "background" && value).length})
        </summary>
        {option("scene", copy.extensionScene)}
        {access.scene && option("edit", copy.extensionEdit)}
        {access.scene && option("delete", copy.extensionDelete)}
        {option("upload", copy.extensionUpload)}
        {option("grid", copy.extensionGrid)}
        {option("fog", copy.extensionFog)}
        {option("history", copy.extensionHistory)}
      </details>
    </fieldset>
  );
}

function linkHint(copy: Copy, publicListing: boolean, board: boolean, extensions: boolean) {
  if (publicListing) return board ? copy.gizmoPublicReviewHelp : copy.gizmoPracticeSubmitHelp;
  return extensions ? copy.gizmoLinkHelp : copy.gizmoSourceHelp;
}
type SubmitProps = {
  installExtension?: InstallExtension;
  board: boolean;
  action: string;
  online: boolean;
  busy: boolean;
  submit: (url: string) => Promise<boolean>;
};
function useGizmoSubmission({
  installExtension,
  board,
  action,
  online,
  busy,
  submit,
}: SubmitProps) {
  const { copy } = useGizmoUi();
  const id = useId();
  const [destination, setDestination] = useState<"board" | "public">("board");
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    error?: boolean;
    link?: { label: string; url: string };
  } | null>(null);
  const publicListing = !board || destination === "public";
  const supportsExtensions = !publicListing && !!installExtension;
  const [source, setSource] = useState("");
  const [review, setReview] = useState<Extension | null>(null);
  const manifest = supportsExtensions && manifestUrl(source, location.origin);
  const helper = linkHint(copy, publicListing, board, supportsExtensions);
  async function send(url: string) {
    if (manifest && installExtension) {
      if (review?.source === manifest) await installExtension(review);
      else setReview(await reviewExtension(manifest));
    } else if (publicListing) {
      const result = await publicReview(url, copy);
      setMessage(result);
      if (result.clear) setSource("");
    } else if (await submit(url)) setSource("");
  }
  const disabled = sending || busy;
  const needsBackground = review && !review.panel && !review.access.background;
  const button =
    manifest && !review ? copy.extensionReview : publicListing ? copy.gizmoSubmitForReview : action;
  async function sendForm() {
    if (inFlight.current || disabled || !online || needsBackground) return;
    const url = manifest || normalizeGizmoLink(source.trim());
    if (!url) {
      setMessage({ text: helper, error: true });
      return;
    }
    inFlight.current = true;
    setSending(true);
    setMessage(null);
    await send(url)
      .catch(() => {
        const text = review
          ? copy.gizmoInstallFailed
          : manifest
            ? copy.extensionError
            : copy.gizmoSubmissionFailed;
        setMessage({ text, error: true });
      })
      .finally(() => {
        inFlight.current = false;
        setSending(false);
      });
  }
  function change(newSource: string, newDestination: "board" | "public") {
    setSource(newSource);
    setDestination(newDestination);
    setMessage(null);
    setReview(null);
  }
  return {
    id,
    copy,
    supportsExtensions,
    helper,
    source,
    change,
    disabled,
    review,
    setReview,
    destination,
    sendForm,
    message,
    button: sending ? copy.loading : button,
    canSend: online && !disabled && !needsBackground,
  };
}
export function GizmoSubmit(props: SubmitProps) {
  const {
    id,
    copy,
    supportsExtensions,
    helper,
    source,
    change,
    disabled,
    review,
    setReview,
    destination,
    sendForm,
    message,
    button,
    canSend,
  } = useGizmoSubmission(props);
  const { board } = props;
  return (
    <form
      data-gizmo-install
      onSubmit={(event) => {
        event.preventDefault();
        void sendForm();
      }}
    >
      <label htmlFor={id} id={id + "-label"}>
        {supportsExtensions ? copy.gizmoLink : copy.gizmoSource}
      </label>
      <p id={id + "-help"}>{helper}</p>
      <input
        data-gizmo-source-input
        id={id}
        name="source"
        value={source}
        type="url"
        autoComplete="off"
        spellCheck={false}
        required
        disabled={disabled}
        aria-labelledby={supportsExtensions ? id + "-label " + id + "-help" : undefined}
        aria-describedby={supportsExtensions ? undefined : id + "-help"}
        placeholder="https://…"
        onChange={(event) => {
          change(event.currentTarget.value, destination);
        }}
      />
      {review && <ExtensionReview entry={review} change={setReview} disabled={disabled} />}
      <div data-gizmo-submit-actions>
        {board ? (
          <select
            aria-label={copy.gizmoDestination}
            value={destination}
            disabled={disabled}
            onChange={(event) => {
              change(source, event.target.value === "public" ? "public" : "board");
            }}
          >
            <option value="board">{copy.gizmoThisBoard}</option>
            <option value="public">{copy.gizmoPublicMarketplace}</option>
          </select>
        ) : (
          <span>{copy.gizmoPublicMarketplace}</span>
        )}
        <button data-gizmo-market-action type="submit" disabled={!canSend}>
          {button}
        </button>
      </div>
      {message && (
        <p role={message.error ? "alert" : "status"}>
          {message.text}
          {message.link && (
            <>
              {" "}
              <a href={message.link.url} target="_blank" rel="noreferrer">
                {message.link.label}
              </a>
            </>
          )}
        </p>
      )}
    </form>
  );
}
