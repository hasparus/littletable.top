import type { Dispatch, SetStateAction } from "react";
import type { Editor } from "tldraw";

import { unlock } from "cuelume";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import "./board.css";

import type { Exit } from "./board";
import type { PassKeeper } from "./bootstrap";
import type { Copy } from "./copy";
import type { PublicLanding } from "./public-landing";
import type { StoredText } from "./stored-text";

import { secretLayerOf } from "../../src/secret-layer";
import { BoardFiles } from "./assets";
import { BoardEditors } from "./board-editors";
import { BoardStatus } from "./board-files";
import { PublicBoardControls } from "./board-frame";
import { BoardGizmoGallery } from "./board-gizmo-gallery";
import { boardLookup } from "./board-gizmo-lookup";
import { BoardLoading } from "./board-loading";
import { keepThumbnail } from "./board-thumbnail";
import { ChatButton, ChatSheet, useChat } from "./chat";
import { colorFor } from "./colors";
import { useBoardDeck } from "./deck";
import { DeckAnnouncement } from "./deck-announcement";
import { DiceSheet } from "./dice";
import { rollSentence } from "./dice-labels";
import { BoardInstallations } from "./gizmo-installed";
import { makeHighlight } from "./highlight";
import { ImageText } from "./image-text";
import { LandingPlaceholder } from "./landing-placeholder";
import { Notice } from "./notice";
import { TrackerAnchorContext } from "./owlbear-placement";
import { PeopleSheet } from "./people";
import { pin, pinForEveryone } from "./pin-store";
import { usePings } from "./pings";
import { PinnedLayer } from "./pins";
import { type Rolls, useRolls } from "./rolls";
import { BoardSearch } from "./search-board";
import { useSearchLayers } from "./search-layers";
import { SEARCH_FIELD_ID, SearchSheet, useSearchJumps } from "./search-sheet";
import { useSummon } from "./summon";
import { useBoardStore } from "./sync";
import { type BoardUi, BoardUiContext, type Panel } from "./ui";

const DiceStage = lazy(async () => {
  const { DiceStage: Stage } = await import("./dice-stage");
  return { default: Stage };
});

function BoardRolls({
  copy,
  editorLayer,
  rolls,
}: {
  copy: Copy;
  editorLayer: HTMLElement | null;
  rolls: Rolls;
}) {
  return (
    <>
      {editorLayer !== null &&
        (rolls.active.length > 0 ||
          (rolls.tray?.events.length ?? 0) > 0 ||
          (rolls.tray?.base.dice.length ?? 0) > 0) && (
          <Suspense fallback={null}>
            <DiceStage copy={copy} editorLayer={editorLayer} rolls={rolls} />
          </Suspense>
        )}
      <div aria-live="polite" className="sr-only">
        {rolls.active.map((roll) => (
          <div key={roll.id}>{rollSentence(copy, roll)}</div>
        ))}
      </div>
    </>
  );
}

// WARNING: Avoid fetching the 3D dice scene when reduced motion is enabled.
const loadDice = () => {
  void import("./dice-stage");
  if (!globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    void import("./dice-scene");
  }
};

// WARNING: Cancel browser pinch zoom for both modified wheel events and Safari gesture events without blocking the editor handlers.
const cancelPinchZoom = (event: Event) => event.preventDefault();
const cancelWheelZoom = (event: WheelEvent) => {
  if (event.ctrlKey || event.metaKey) cancelPinchZoom(event);
};

function keepBoardZoom(shell: HTMLDivElement | null) {
  if (shell === null) return;
  shell.addEventListener("gesturestart", cancelPinchZoom);
  shell.addEventListener("gesturechange", cancelPinchZoom);
  shell.addEventListener("wheel", cancelWheelZoom, { passive: false });
  return () => {
    shell.removeEventListener("gesturestart", cancelPinchZoom);
    shell.removeEventListener("gesturechange", cancelPinchZoom);
    shell.removeEventListener("wheel", cancelWheelZoom);
  };
}

// WARNING: Keep the timer fallback for Safari versions without requestIdleCallback.
function warmUpDice(): () => void {
  if ("requestIdleCallback" in globalThis) {
    const handle = requestIdleCallback(loadDice, { timeout: 5000 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(loadDice, 1500);
  return () => clearTimeout(handle);
}

export function BoardCanvas({
  active,
  backdrop = false,
  chatSlot = null,
  panel,
  setPanel,
  overlay = false,
  waiting = false,
  copy,
  exit,
  keeper,
  landing,
  language,
  licenseKey,
  onEditor,
  texts,
}: {
  active: boolean;
  backdrop?: boolean;
  panel: Panel | null;
  setPanel: Dispatch<SetStateAction<Panel | null>>;
  /** Where the board's top-right row takes the chat button. */
  chatSlot?: HTMLElement | null;
  overlay?: boolean;
  waiting?: boolean;
  copy: Copy;
  exit: Exit;
  keeper: PassKeeper;
  landing?: PublicLanding;
  language: string;
  licenseKey: string;
  onEditor?: (editor: Editor | null) => void;
  /** The text stored for this layer's images, which outlives the canvas. */
  texts: StoredText;
}) {
  const { person } = keeper.bootstrap;
  const board = keeper.secret ? secretLayerOf(keeper.bootstrap.board) : keeper.bootstrap.board;
  const color = colorFor(person.id);
  const [editor, setEditor] = useState<Editor | null>(null);
  const rolls = useRolls(keeper, editor);
  const canUseGizmos = !keeper.secret && landing === undefined;
  const deck = useBoardDeck(keeper, canUseGizmos);
  const pings = usePings(keeper);
  const chat = useChat(keeper, editor);
  const { receiveSummon, summon } = useSummon(editor, active, keeper);
  const receivePin = useCallback((id: string) => pin(board, id), [board]);
  const [pinFailed, setPinFailed] = useState(false);
  useEffect(() => {
    if (!pinFailed) return;
    const timer = setTimeout(() => setPinFailed(false), PIN_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [pinFailed]);
  const showToEveryone = useMemo(
    () =>
      summon === undefined
        ? undefined
        : async (id: string) => {
            const shown = await pinForEveryone(keeper, id);
            setPinFailed(!shown);
            return shown;
          },
    [keeper, summon],
  );
  const files = useMemo(() => new BoardFiles(keeper, landing !== undefined), [keeper, landing]);
  const installations = useMemo(() => boardLookup(keeper), [keeper]);
  const { refusal, store, gizmoRevision, drawerRevision } = useBoardStore({
    active,
    color,
    files,
    keeper,
    removeGizmo: installations.remove,
    receiveChat: chat.receive,
    receivePing: pings.receive,
    receivePin,
    receiveSummon,
    rolls,
    texts,
  });
  const usable = active && store.status === "synced-remote";
  const online = usable && store.connectionStatus === "online";
  const { refreshTray } = rolls;
  useEffect(() => {
    if (online) void refreshTray();
  }, [online, refreshTray]);
  useEffect(() => (usable ? warmUpDice() : undefined), [usable]);
  // WARNING: Fetch the files cookie before any panel needs to display authenticated images.
  useEffect(() => {
    if (usable) files.keepReadable();
  }, [files, usable]);
  const connecting = active && store.status === "loading";
  const [connection, setConnection] = useState({ connecting, stalled: false });
  if (connection.connecting !== connecting) {
    setConnection({ connecting, stalled: false });
  }
  useEffect(() => {
    if (!connecting) return;
    const timer = setTimeout(() => setConnection({ connecting, stalled: true }), STALLED_AFTER_MS);
    return () => clearTimeout(timer);
  }, [connecting]);

  const [trackerAnchor, setTrackerAnchor] = useState<HTMLDivElement | null>(null);
  const [editorLayer, setEditorLayer] = useState<HTMLDivElement | null>(null);
  const thumbnail = useRef<ReturnType<typeof keepThumbnail> | null>(null);
  useEffect(() => {
    const grant = keeper.bootstrap.thumbnail;
    if (editor === null || grant === undefined || keeper.secret || landing !== undefined) return;
    const capture = keepThumbnail(editor, board, grant);
    thumbnail.current = capture;
    return () => {
      capture.dispose();
      thumbnail.current = null;
    };
  }, [board, editor, keeper, landing]);
  useEffect(() => {
    thumbnail.current?.setAvailable(online);
  }, [board, editor, keeper, landing, online]);
  const [readChat, setReadChat] = useState(0);
  if (panel === "chat" && readChat !== chat.latestIncoming) setReadChat(chat.latestIncoming);
  const { refresh } = chat;
  const openOfflineChat = !keeper.secret && !online && panel === "chat";
  useEffect(() => {
    if (!online && !openOfflineChat) return;
    const pending = new AbortController();
    void refresh(pending.signal);
    return () => pending.abort();
  }, [online, openOfflineChat, refresh]);
  const [typing, setTyping] = useState(false);
  const [naming, setNaming] = useState<BoardUi["naming"]>(null);
  const [rollDraft, setRollDraft] = useState("");
  const highlight = useMemo(() => makeHighlight(), []);
  const { put } = useSearchLayers();
  const search = useMemo(
    () => (editor === null ? null : new BoardSearch(editor, { secret: keeper.secret, texts })),
    [editor, keeper.secret, texts],
  );
  useEffect(() => {
    if (search === null) return;
    const stop = search.start();
    put(search.secret, search);
    return () => {
      put(search.secret, null);
      stop();
    };
  }, [put, search]);
  useSearchJumps({ active, copy, highlight, search });
  useEffect(() => {
    if (search === null || !usable) return;
    return new ImageText({ files, keeper, texts }).start();
  }, [files, keeper, search, texts, usable]);
  const shownPings = active && !keeper.secret ? pings : undefined;
  const ui = useMemo<BoardUi>(
    () => ({
      board,
      canPlaceGizmos: canUseGizmos,
      close: (name) => {
        setPanel((current) => (current === name ? null : current));
      },
      color,
      copy,
      editor,
      exit,
      files,
      highlight,
      locale: language,
      naming,
      open: (next, options) => {
        if (next === "chat" && navigator.maxTouchPoints > 0) void unlock();
        setPanel(next);
        setTyping(options?.typing ?? false);
        if (next !== "search") setNaming(null);
      },
      panel,
      person,
      pings: shownPings,
      rollDraft,
      rolls,
      setNaming,
      setRollDraft,
      showToEveryone,
      summon,
      typing,
    }),
    [
      board,
      canUseGizmos,
      color,
      copy,
      editor,
      exit,
      files,
      highlight,
      language,
      naming,
      panel,
      person,
      setPanel,
      shownPings,
      rollDraft,
      rolls,
      showToEveryone,
      summon,
      typing,
    ],
  );
  const { open } = ui;
  useEffect(
    () => (active && editor !== null ? searchFromKeyboard(open) : undefined),
    [active, editor, open],
  );
  if (refusal === "full") return active ? <Notice action={exit} text={copy.boardFull} /> : null;
  if (refusal !== null) return active ? <BoardLoading text={copy.loading} /> : null;
  if (store.status === "error") {
    return active ? (
      <Notice
        action={{ label: copy.reload, run: () => location.reload() }}
        text={copy.bootstrapFailed}
      />
    ) : null;
  }
  const chatButton = <ChatButton unread={chat.latestIncoming > readChat} />;
  const offline =
    (store.status === "synced-remote" && store.connectionStatus === "offline") ||
    (connecting && connection.stalled);

  return (
    <BoardUiContext.Provider value={ui}>
      <div
        className="fixed inset-0 overflow-hidden"
        data-board-shell
        data-frosted={keeper.secret && !active ? "" : undefined}
        data-foreground={active ? "" : undefined}
        hidden={!active && !backdrop}
        style={keeper.secret && editor === null ? { visibility: "hidden" } : undefined}
        ref={keepBoardZoom}
      >
        <BoardInstallations
          lookup={installations}
          revision={gizmoRevision}
          online={online && canUseGizmos}
        >
          <TrackerAnchorContext.Provider value={setTrackerAnchor}>
            <BoardEditors
              active={active}
              deck={active && online && canUseGizmos ? deck : undefined}
              editorLayerRef={setEditorLayer}
              overlay={overlay}
              showUi={active || waiting}
              landing={landing}
              licenseKey={licenseKey}
              onEditor={(mounted) => {
                setEditor(mounted);
                onEditor?.(mounted);
              }}
              secret={keeper.secret}
              store={store}
            />
          </TrackerAnchorContext.Provider>
        </BoardInstallations>
        {landing && editor === null && <LandingPlaceholder copy={landing.copy} />}
        {landing !== undefined && <PublicBoardControls account={exit} chat={chatButton} />}
        {active && <BoardStatus offline={offline} />}
        {chatSlot !== null && createPortal(chatButton, chatSlot)}
        {active && panel === "dice" && <DiceSheet />}
        {active && panel === "search" && <SearchSheet />}
        {active && panel === "people" && <PeopleSheet />}
        {active && canUseGizmos && editor && (
          <BoardGizmoGallery
            drawerRevision={drawerRevision}
            anchor={trackerAnchor}
            editor={editor}
            online={online}
            deck={deck}
            keeper={keeper}
            revision={gizmoRevision}
          />
        )}
        {active && canUseGizmos && <DeckAnnouncement name={deck.revealed?.name ?? ""} />}
        <BoardRolls copy={copy} editorLayer={active ? editorLayer : null} rolls={rolls} />
        {editor !== null && <PinnedLayer editor={editor} />}
        {pinFailed && (
          <p
            className="fixed top-16 left-1/2 z-60 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-xl bg-bg-secondary px-4 py-2 text-sm shadow-toast"
            role="status"
          >
            {copy.showFailed}
          </p>
        )}
      </div>
      {!keeper.secret && <ChatSheet chat={chat} shown={panel === "chat"} />}
    </BoardUiContext.Provider>
  );
}

const STALLED_AFTER_MS = 8000;
const PIN_NOTICE_MS = 4000;

// WARNING: Listen during capture so tldraw and the browser do not intercept board search first.
function searchFromKeyboard(open: BoardUi["open"]): () => void {
  const find = (event: KeyboardEvent) => {
    const mod = /Mac|iPhone|iPad/u.test(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (!mod || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
    if (document.querySelector("dialog:modal")) return;
    event.preventDefault();
    event.stopPropagation();
    const field = document.getElementById(SEARCH_FIELD_ID);
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    } else open("search", { typing: true });
  };
  document.addEventListener("keydown", find, { capture: true });
  return () => document.removeEventListener("keydown", find, { capture: true });
}
