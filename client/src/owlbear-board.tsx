import { useEffect, useState } from "react";
import { type Editor, useValue } from "tldraw";
/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw exposes its scene and token metadata through its Shape API. */
import { z } from "zod";

import type { PassKeeper } from "./bootstrap";

import { trackerOrigin } from "../../src/owlbear-practice-source";
import {
  initiativeValue,
  type Listing,
  type TrackerItem,
  TrackerPanel,
  readListing,
  trackerKey,
} from "./owlbear-tracker";
import { useBoardUi } from "./ui";

const copy = {
  en: {
    details: "Owlbear Initiative Tracker",
    review:
      "This extension can read selected pieces and change their initiative. Its publisher can update its code at any time.",
    install: "Install for this board",
    open: "Open tracker",
    remove: "Uninstall",
    add: "Add selected pieces",
    drop: "Remove selected pieces",
    hint: "Select shapes or images on the board to add them to the encounter.",
    error: "Could not load the tracker. Try again.",
    retry: "Try again",
  },
  pl: {
    details: "Inicjatywa Owlbear",
    review:
      "Rozszerzenie ma dostęp do wybranych elementów i ich inicjatywy. Wydawca może w każdej chwili zmienić jego kod.",
    install: "Zainstaluj na tej planszy",
    open: "Otwórz inicjatywę",
    remove: "Odinstaluj",
    add: "Dodaj wybrane elementy",
    drop: "Usuń wybrane elementy",
    hint: "Zaznacz kształty lub obrazy na planszy, aby dodać je do spotkania.",
    error: "Nie udało się wczytać inicjatywy. Spróbuj ponownie.",
    retry: "Spróbuj ponownie",
  },
};

function BoardEncounter({ editor, entry }: { editor: Editor; entry: Listing }) {
  const { person, locale } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const { items, selected } = useValue(
    "Initiative tokens",
    () => {
      const selectedIds = new Set(person.owner ? editor.getSelectedShapeIds() : []);
      const items: TrackerItem[] = [];
      for (const token of editor.getCurrentPageShapesSorted()) {
        if (token.type !== "image" && token.type !== "geo") continue;
        if (editor.isShapeHidden(token)) continue;
        const value = initiativeValue.safeParse(token.meta[trackerKey]).data;
        if (!value && !selectedIds.has(token.id)) continue;
        const label = (
          editor.getShapeUtil(token).getText(token)?.trim() ||
          (token.type === "image" && token.props.altText) ||
          token.id.slice(6)
        ).slice(0, 100);
        items.push({
          id: token.id,
          type: "IMAGE",
          layer: "CHARACTER",
          name: label,
          text: { plainText: label },
          visible: true,
          metadata: value ? { [trackerKey]: value } : {},
        });
      }
      return {
        items,
        selected: items
          .filter((actor) => selectedIds.has(actor.id) && !editor.isShapeOrAncestorLocked(actor.id))
          .slice(0, 128),
      };
    },
    [editor, person.owner],
  );
  return (
    <>
      {person.owner && selected.length === 0 && <p>{labels.hint}</p>}
      <TrackerPanel
        entry={entry}
        items={items}
        selected={selected}
        owner={person.owner}
        labels={{ add: labels.add, remove: labels.drop }}
        update={(updates) => {
          if (editor.getIsReadonly()) return;
          editor.run(() => {
            for (const { id, value } of updates) {
              const token = editor.getShape(id);
              if (!token || editor.isShapeOrAncestorLocked(token)) continue;
              editor.updateShape({ id, type: token.type, meta: { [trackerKey]: value } });
            }
          });
        }}
      />
    </>
  );
}

const installation = z.object({ installed: z.boolean(), publisher: z.url() });

async function trackerState(
  keeper: PassKeeper,
  method: "GET" | "PUT" | "DELETE",
  signal: AbortSignal,
) {
  const res = await fetch(keeper.room + "/owlbear", {
    method,
    headers: { Authorization: "Bearer " + (await keeper.pass()) },
    signal,
  });
  if (!res.ok) throw new Error("Tracker unavailable");
  return installation.parse(await res.json());
}

export function OwlbearBoard({
  editor,
  keeper,
  revision,
}: {
  editor: Editor;
  keeper: PassKeeper;
  revision: number;
}) {
  const { person, locale } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const [state, setState] = useState<z.infer<typeof installation> | null>(null);
  const installed = state?.installed ?? null;
  const publisher = state?.publisher ?? trackerOrigin;
  const [entry, setEntry] = useState<Listing | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void trackerState(keeper, "GET", controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setState(value);
        if (!value.installed) setEntry(null);
      },
      () => {
        if (!controller.signal.aborted) setError(true);
      },
    );
    return () => controller.abort();
  }, [keeper, revision, attempt]);

  async function action(remove: boolean) {
    setError(false);
    setBusy(true);
    try {
      if (remove) {
        setState(await trackerState(keeper, "DELETE", AbortSignal.timeout(10_000)));
        setEntry(null);
      } else {
        const listing = await readListing(publisher + "/manifest.json", [publisher]);
        if (!installed) setState(await trackerState(keeper, "PUT", AbortSignal.timeout(10_000)));
        setEntry(listing);
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if ((!installed && !person.owner) || (installed === null && !error)) return null;
  return (
    <details data-owlbear-install>
      <summary>{labels.details}</summary>
      {!entry && installed !== null && (
        <>
          <p>
            {labels.review}{" "}
            <a href={publisher} target="_blank" rel="noreferrer">
              {new URL(publisher).host}
            </a>
          </p>
          <button
            type="button"
            data-gizmo-market-action
            disabled={busy}
            onClick={() => void action(false)}
          >
            {installed ? labels.open : labels.install}
          </button>
        </>
      )}
      {entry && installed && <BoardEncounter editor={editor} entry={entry} />}
      {error && <p role="alert">{labels.error}</p>}
      {installed === null && error && (
        <button
          type="button"
          onClick={() => {
            setError(false);
            setAttempt((value) => value + 1);
          }}
        >
          {labels.retry}
        </button>
      )}
      {installed && person.owner && (
        <button
          type="button"
          data-gizmo-market-action
          disabled={busy}
          onClick={() => void action(true)}
        >
          {labels.remove}
        </button>
      )}
    </details>
  );
}
