import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { type Editor, useValue } from "tldraw";

import type { PassKeeper } from "./bootstrap";

import { trackerPresentation, type TrackerPresentation } from "../../src/owlbear-practice-source";
/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw exposes its scene and token metadata through its Shape API. */
import {
  initiativeValue,
  type Listing,
  trackerKey,
  readListing,
  trackerState,
  type TrackerInstallation,
} from "./owlbear-extension";
import { placeTrackerWindow, removeTrackerWindow } from "./owlbear-placement";
import { type TrackerItem, TrackerPanel } from "./owlbear-tracker";
import { TrackerFloating } from "./tracker-floating";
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
    presentation: "Show tracker in",
    board: "Board piece",
    drawer: "Gizmo gallery",
    floating: "Floating window",
    close: "Close window",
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
    presentation: "Miejsce wyświetlania",
    board: "Element planszy",
    drawer: "Galeria Gizmos",
    floating: "Osobne okno",
    close: "Zamknij okno",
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
        if ((token.type !== "image" && token.type !== "geo") || token.meta.owlbearInitiativePanel)
          continue;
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
        editor={editor}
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

function TrackerMenu({
  labels,
  docked,
  encounter,
  state,
  canManage,
  error,
  busy,
  choose,
  remove,
  openButton,
}: {
  labels: typeof copy.en;
  docked: boolean;
  encounter: ReactNode;
  state: TrackerInstallation;
  canManage: boolean;
  error: boolean;
  busy: boolean;
  choose: (value: string) => void;
  remove: () => void;
  openButton: ReactNode;
}) {
  return (
    <details data-owlbear-install>
      <summary>{labels.details}</summary>
      {!docked && (
        <>
          <p>
            {labels.review}{" "}
            <a href={state.publisher} target="_blank" rel="noreferrer">
              {new URL(state.publisher).host}
            </a>
          </p>
          {openButton}
        </>
      )}
      {docked && encounter}
      {canManage && (
        <>
          <label>
            {labels.presentation}{" "}
            <select
              value={state.presentation}
              disabled={busy}
              onChange={(e) => choose(e.currentTarget.value)}
            >
              <option value="drawer">{labels.drawer}</option>
              <option value="board">{labels.board}</option>
              <option value="floating">{labels.floating}</option>
            </select>
          </label>
          <button type="button" data-gizmo-market-action disabled={busy} onClick={remove}>
            {labels.remove}
          </button>
        </>
      )}
      {error && <p role="alert">{labels.error}</p>}
    </details>
  );
}

type BoardTrackerProps = {
  editor: Editor;
  keeper: PassKeeper;
  state: TrackerInstallation;
  changed: (next: TrackerInstallation) => void;
  slot: HTMLDivElement | null;
  anchor: HTMLDivElement | null;
};
function useBoardTracker({ editor, keeper, state, changed, anchor }: BoardTrackerProps) {
  const { person, locale } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const [entry, setEntry] = useState<Listing | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const panel = state.installed && entry?.origin === state.publisher ? entry : null;

  function run(task: Promise<void>) {
    setError(false);
    setBusy(true);
    void task.catch(() => setError(true)).finally(() => setBusy(false));
  }
  async function open() {
    const listing = await readListing(state.publisher + "/manifest.json", [state.publisher]);
    if (!state.installed)
      changed(await trackerState(keeper, "PUT", AbortSignal.timeout(10_000), state.publisher));
    if (state.presentation === "board" && !anchor && person.owner)
      placeTrackerWindow(editor, labels.details);
    setEntry(listing);
  }
  async function present(mode: TrackerPresentation) {
    const result = await trackerState(
      keeper,
      "PATCH",
      AbortSignal.timeout(10_000),
      state.publisher,
      mode,
    );
    if (mode === "board") placeTrackerWindow(editor, labels.details);
    else removeTrackerWindow(editor);
    changed(result);
  }
  async function remove() {
    changed(await trackerState(keeper, "DELETE", AbortSignal.timeout(10_000), state.publisher));
    removeTrackerWindow(editor);
    setEntry(null);
  }
  function choose(value: string) {
    const mode = trackerPresentation(value);
    if (mode) run(present(mode));
  }
  return {
    owner: person.owner,
    labels,
    panel,
    busy,
    error,
    open: () => run(open()),
    remove: () => run(remove()),
    choose,
    close: () => setEntry(null),
  };
}
export function OwlbearBoard(props: BoardTrackerProps) {
  const { editor, state, slot, anchor } = props;
  const { owner, labels, panel, busy, error, open, remove, choose, close } = useBoardTracker(props);
  const openButton = (
    <button type="button" data-gizmo-market-action disabled={busy} onClick={open}>
      {state.installed ? labels.open : labels.install}
    </button>
  );
  const encounter = panel ? <BoardEncounter editor={editor} entry={panel} /> : openButton;
  if (!state.installed && !owner) return null;
  return (
    <>
      {slot &&
        createPortal(
          <TrackerMenu
            labels={labels}
            docked={!!panel && state.presentation === "drawer"}
            encounter={encounter}
            state={state}
            canManage={owner && state.installed}
            error={error}
            busy={busy}
            choose={choose}
            remove={remove}
            openButton={openButton}
          />,
          slot,
        )}
      {state.installed &&
        state.presentation === "board" &&
        anchor &&
        createPortal(
          <div data-owlbear-install="">
            <h2>{labels.details}</h2>
            {encounter}
            {error && <p role="alert">{labels.error}</p>}
          </div>,
          anchor,
        )}
      {panel && state.presentation === "floating" && (
        <TrackerFloating title={labels.details} closeLabel={labels.close} close={close}>
          {encounter}
        </TrackerFloating>
      )}
    </>
  );
}
