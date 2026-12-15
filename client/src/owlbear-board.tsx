import { useState } from "react";
import { createPortal } from "react-dom";
import { type Editor, useValue } from "tldraw";

import type { Installation, ExtensionCommand } from "../../src/owlbear-installation";
import type { PassKeeper } from "./bootstrap";
import type { LocalDrawing } from "./owlbear-local";

import { trackerPresentation } from "../../src/owlbear-practice-source";
import { Icon } from "./icons";
import { EffectLayer } from "./owlbear-effects";
import { extensionState } from "./owlbear-extension";
import { gridSettings } from "./owlbear-grid";
import { sceneItems } from "./owlbear-items";
import { MapControls, WeatherTarget } from "./owlbear-maps";
import { placeTrackerWindow, removeTrackerWindow } from "./owlbear-placement";
import { readFog } from "./owlbear-scene";
import { useExtensionSession } from "./owlbear-session";
import { type ExtensionPage, TrackerPanel } from "./owlbear-tracker";
import { weatherManifest, weatherScene } from "./owlbear-weather";
import { TrackerFloating } from "./tracker-floating";
import { useBoardUi } from "./ui";

const copy = {
  en: {
    open: "Open",
    approve: "Approve access",
    remove: "Uninstall",
    error: "Could not load or update this extension.",
    presentation: "Show in",
    board: "Board piece",
    drawer: "Gizmo gallery",
    floating: "Floating window",
    close: "Close window",
    stop: "Stop tool",
  },
  pl: {
    open: "Otwórz",
    approve: "Zezwól na dostęp",
    remove: "Odinstaluj",
    error: "Nie udało się wczytać lub zmienić rozszerzenia.",
    presentation: "Miejsce wyświetlania",
    board: "Element planszy",
    drawer: "Galeria Gizmos",
    floating: "Osobne okno",
    close: "Zamknij okno",
    stop: "Wyłącz narzędzie",
  },
};

function LocalLayer({ editor, items }: { editor: Editor; items: LocalDrawing[] }) {
  const camera = useValue("Extension drawings", () => editor.getCamera(), [editor]);
  const canvas = editor.getContainer().querySelector(".tl-canvas");
  if (!canvas) return null;
  return createPortal(
    <svg
      aria-hidden="true"
      width="100%"
      height="100%"
      style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 998 }}
    >
      <g transform={`scale(${camera.z}) translate(${camera.x} ${camera.y})`}>
        {items.map(
          ({ id, visible, position, width, height, rotation, style, scale, shapeType }) => {
            if (visible === false) return null;
            const x = width / 2,
              y = height / 2;
            return (
              <g
                key={id}
                transform={`translate(${position.x} ${position.y}) rotate(${rotation ?? 0}) scale(${scale?.x ?? 1} ${scale?.y ?? 1})`}
                stroke={style?.strokeColor ?? "currentColor"}
                strokeOpacity={style?.strokeOpacity}
                strokeWidth={style?.strokeWidth}
                fill={style?.fillColor ?? "none"}
                fillOpacity={style?.fillOpacity}
              >
                {shapeType === "CIRCLE" ? (
                  <ellipse rx={x} ry={y} />
                ) : shapeType === "RECTANGLE" ? (
                  <rect x={-x} y={-y} width={width} height={height} />
                ) : (
                  <polygon
                    points={
                      shapeType === "TRIANGLE"
                        ? `0,${-y} ${x},${y} ${-x},${y}`
                        : `${-x},0 ${-x / 2},${-y} ${x / 2},${-y} ${x},0 ${x / 2},${y} ${-x / 2},${y}`
                    }
                  />
                )}
              </g>
            );
          },
        )}
      </g>
    </svg>,
    canvas,
  );
}

function ExtensionLayers({
  editor,
  state,
  owner,
}: {
  editor: Editor;
  state: Installation;
  owner: boolean;
}) {
  const { id, access } = state;
  const fog = useValue("Extension fog", () => readFog(editor, id), [editor, id]);
  const grid = useValue("Extension grid", () => gridSettings(editor, id), [editor, id]);
  const showGrid = access.grid && grid.style.lineOpacity > 0;
  const camera = useValue("Grid position", () => (showGrid ? editor.getCamera() : null), [
    editor,
    showGrid,
  ]);
  const canvas = editor.getContainer().querySelector(".tl-canvas");
  if (!canvas) return null;
  const { lineType, lineColor, lineOpacity, lineWidth } = grid.style;
  const size = grid.dpi * (camera?.z ?? 1);
  const stroke =
    lineColor === "LIGHT"
      ? "white"
      : lineColor === "DARK"
        ? "black"
        : lineColor === "HIGHLIGHT"
          ? "#f0523c"
          : lineColor;
  const dash = lineType === "DASHED" ? "6 4" : lineType === "DOTTED" ? "1 3" : undefined;
  return createPortal(
    <>
      {camera && size >= 3 && (
        <svg
          aria-hidden="true"
          width="100%"
          height="100%"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            zIndex: 997,
            opacity: lineOpacity,
          }}
        >
          <defs>
            <pattern
              id={"grid-" + id}
              x={camera.x * camera.z}
              y={camera.y * camera.z}
              width={size}
              height={size}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M${size} 0H0V${size}`}
                fill="none"
                stroke={stroke}
                strokeWidth={2 * lineWidth}
                strokeDasharray={dash}
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#grid-${id})`} />
        </svg>
      )}
      {access.fog && fog.filled && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            backgroundColor: fog.style.color,
            opacity: owner ? 0.35 : 1,
            zIndex: 999,
          }}
        />
      )}
    </>,
    canvas,
  );
}

type BoardProps = {
  editor: Editor;
  keeper: PassKeeper;
  state: Installation;
  changed: (next: Installation[]) => void;
  slot: HTMLDivElement | null;
  anchor: HTMLDivElement | null;
};

function ActionStatus({
  session,
  slot,
  error,
}: {
  session: ReturnType<typeof useExtensionSession>;
  slot: HTMLDivElement | null;
  error: string;
}) {
  if (!slot) return null;
  return createPortal(
    <>
      {session.failed && <p role="alert">{error}</p>}
      {session.title && <strong>{session.title}</strong>}
      {session.badgeText && (
        <span data-extension-badge style={{ backgroundColor: session.badgeBackgroundColor }}>
          {session.badgeText}
        </span>
      )}
    </>,
    slot,
  );
}

function ExtensionRuntime({
  editor,
  state,
  keeper,
  slot,
  anchor,
  open,
  toggle,
  pageSelected,
}: BoardProps & { pageSelected: boolean; open: boolean; toggle: (open: boolean) => void }) {
  const { person, locale } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const [pages, setPages] = useState<ExtensionPage[]>([]);
  const session = useExtensionSession(keeper, editor, state);
  const pageItem = session.pageItem?.item;
  const { items, selected } = useValue(
    "Extension pieces",
    () =>
      pageItem
        ? weatherScene(editor, state, person.owner, pageItem, pageSelected)
        : sceneItems(editor, state, person.owner),
    [editor, state, person.owner, pageItem, pageSelected],
  );
  const board = {
    slot,
    closeLabel: labels.stop,
    session,
    entry: state,
    open,
    toggle,
    pages,
    setPages,
  };
  function panel(url: string, hidden = false, page?: ExtensionPage) {
    const entry = {
      name: state.name,
      origin: new URL(state.source).origin,
      panel: url,
      width: state.width,
    };
    return (
      <TrackerPanel
        key={url}
        editor={editor}
        entry={entry}
        board={board}
        items={items}
        selected={selected}
        owner={person.owner}
        hidden={hidden}
        page={page}
      />
    );
  }
  const drawings = session.localItems.filter((item) => item.type === "SHAPE");
  const effects = session.localItems.filter((item) => item.type === "EFFECT");
  const destination = state.presentation === "board" ? anchor : slot;
  if (!session.ready)
    return <ActionStatus session={session} slot={destination ?? slot} error={labels.error} />;
  const action = open && state.panel && panel(state.panel);
  return (
    <>
      <ActionStatus session={session} slot={slot} error={labels.error} />
      {action &&
        (state.presentation === "floating" ? (
          <TrackerFloating
            title={session.title ?? state.name}
            closeLabel={labels.close}
            close={() => toggle(false)}
          >
            {action}
          </TrackerFloating>
        ) : (
          destination && createPortal(action, destination)
        ))}
      {state.access.background && state.background && panel(state.background, true)}
      {drawings.length > 0 && <LocalLayer editor={editor} items={drawings} />}
      {effects.length > 0 && (
        <EffectLayer
          pageItemId={pageItem?.id}
          editor={editor}
          items={items}
          effects={effects}
          id={state.id}
        />
      )}
      {pages.map((page) =>
        page.modal ? (
          <TrackerFloating
            key={page.id}
            title={state.name}
            closeLabel={labels.close}
            close={() => setPages((prev) => prev.filter((p) => p.id !== page.id))}
          >
            {panel(page.url, false, page)}
          </TrackerFloating>
        ) : (
          <div key={page.id} data-extension-popover>
            {panel(page.url, false, page)}
          </div>
        ),
      )}
    </>
  );
}

function Management({ editor, keeper, state, changed }: BoardProps) {
  const { locale, copy: boardCopy } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const { source, presentation } = state;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function change(command: ExtensionCommand) {
    setBusy(true);
    setError(false);
    await extensionState(keeper, command)
      .then((result) => {
        if (command.kind === "present" && command.presentation === "board")
          placeTrackerWindow(editor, state.name);
        else if (command.kind !== "approve" && presentation === "board")
          removeTrackerWindow(editor);
        changed(result);
      })
      .catch(() => setError(true))
      .finally(() => setBusy(false));
  }
  return (
    <div data-extension-actions>
      {!state.approved && (
        <>
          <p>{boardCopy.extensionTrust}</p>
          <button
            type="button"
            data-gizmo-market-action
            disabled={busy}
            onClick={() => void change({ kind: "approve", source })}
          >
            {labels.approve}
          </button>
        </>
      )}
      {state.approved && state.panel && (
        <select
          aria-label={labels.presentation}
          value={presentation}
          disabled={busy}
          onChange={(event) => {
            const mode = trackerPresentation(event.target.value);
            if (mode) void change({ kind: "present", source, presentation: mode });
          }}
        >
          <option value="drawer">{labels.drawer}</option>
          <option value="board">{labels.board}</option>
          <option value="floating">{labels.floating}</option>
        </select>
      )}
      <small>{new URL(source).host}</small>
      <button
        type="button"
        data-extension-remove
        disabled={busy}
        onClick={() => void change({ kind: "remove", source })}
      >
        <Icon name="Trash" className="size-4" />
        {labels.remove}
      </button>
      {error && <p role="alert">{labels.error}</p>}
    </div>
  );
}
function TargetControls({
  pageSelected,
  setPageSelected,
  ...props
}: BoardProps & {
  pageSelected: boolean;
  setPageSelected: (next: boolean) => void;
}) {
  const { person } = useBoardUi();
  const { state, editor } = props;
  if (!person.owner || !state.approved) return null;
  if (state.source === weatherManifest)
    return (
      <WeatherTarget {...props} pageSelected={pageSelected} setPageSelected={setPageSelected} />
    );
  return state.access.scene ? <MapControls editor={editor} /> : null;
}
function showPanel(state: Installation, open: boolean, mount: HTMLDivElement | null) {
  return open && (state.presentation !== "drawer" || !!mount);
}
export function OwlbearBoard(props: BoardProps) {
  const { editor, state, slot, anchor } = props;
  const { person, locale } = useBoardUi();
  const labels = copy[locale === "pl" ? "pl" : "en"];
  const [mount, setMount] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pageSelected, setPageSelected] = useState(true);
  const visible = showPanel(state, open, mount);
  const { source, presentation } = state;
  const launch = state.approved && (
    <button
      type="button"
      data-gizmo-market-action
      onClick={() => {
        if (presentation === "board" && !anchor && person.owner)
          placeTrackerWindow(editor, state.name);
        setOpen(true);
      }}
    >
      {labels.open}
    </button>
  );
  return (
    <>
      <ExtensionLayers editor={editor} state={state} owner={person.owner} />
      {slot &&
        createPortal(
          <details data-owlbear-install>
            <summary>
              <span>{state.name}</span>
              <Icon name="ChevronDown" />
            </summary>
            <TargetControls
              {...props}
              pageSelected={pageSelected}
              setPageSelected={setPageSelected}
            />
            {state.panel && (!open || presentation !== "drawer") && launch}
            <div data-extension-controls ref={setMount} />
            {person.owner ? <Management {...props} /> : <small>{new URL(source).host}</small>}
          </details>,
          slot,
        )}
      {presentation === "board" &&
        anchor &&
        createPortal(
          <div data-owlbear-install="">
            <h2>{state.name}</h2>
            {!open && launch}
          </div>,
          anchor,
        )}
      {state.approved && (visible || state.access.background) && (
        <ExtensionRuntime
          {...props}
          pageSelected={pageSelected}
          slot={mount}
          open={visible}
          toggle={setOpen}
        />
      )}
    </>
  );
}
