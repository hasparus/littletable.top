import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { atom, type Editor, useValue } from "tldraw";

import type { Language } from "../settings";
import type { PublicLanding } from "./public-landing";
import type { Jump } from "./search-layer";
import type { Panel } from "./ui";

import { KEY_OF } from "../../src/text-result";
import { BackgroundSlot } from "./board-background";
import { BoardLoading } from "./board-loading";
import { BoardNameProvider } from "./board-name";
import { BoardShare } from "./board-share";
import { useBoardViewport } from "./board-viewport";
import {
  type Answer,
  type Bootstrap,
  type Door,
  type Ending,
  knock,
  PassKeeper,
} from "./bootstrap";
import { BoardCanvas } from "./canvas";
import { type Copy, fill } from "./copy";
import { FeedbackProvider } from "./feedback";
import { BOARDS_SIGN_IN } from "./front-page";
import { Icon } from "./icons";
import { LandingPlaceholder } from "./landing-placeholder";
import { NameForm } from "./name-form";
import { Notice } from "./notice";
import { handOverControls, rememberOpened } from "./prerender";
import { SearchLayersProvider } from "./search-layers";
import { alignLayers, carryTool, openOverlay } from "./secret-backdrop";
import { StoredText } from "./stored-text";
import { textEngines } from "./text-support";

type Stage =
  | { ending: Ending; exit: Exit; kind: "ended" }
  | { error: string | null; kind: "name" }
  | { exit: Exit; keeper: PassKeeper; kind: "ready" }
  | { kind: "failed"; text: string }
  | { kind: "loading" };

export type Exit = { href: string; label: string };

type Layer = "shared" | "overlay" | "manage" | "full" | "unavailable";

type Mount = {
  copy: Copy;
  door: Door;
  feedback: boolean;
  fallbackExit: Exit;
  first: Promise<Answer>;
  landing?: PublicLanding;
  language: Language;
  licenseKey: string;
};

function useSharingWidth(row: HTMLElement | null) {
  useLayoutEffect(() => {
    const layout = row?.parentElement;
    if (row === null || !layout) return;
    const measure = new ResizeObserver(() =>
      layout.style.setProperty("--board-sharing-width", `${row.offsetWidth}px`),
    );
    measure.observe(row);
    return () => measure.disconnect();
  }, [row]);
}

function ReadyBoard({
  copy,
  exit,
  keeper,
  landing,
  language,
  licenseKey,
}: Pick<Mount, "copy" | "landing" | "language" | "licenseKey"> & {
  exit: Exit;
  keeper: PassKeeper;
}) {
  useBoardViewport();
  useLayoutEffect(handOverControls, []);
  const [shared, setShared] = useState<Editor | null>(null);
  const [background, setBackground] = useState<HTMLDivElement | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [privateEditor, setPrivateEditor] = useState<Editor | null>(null);
  const [layer, setLayer] = useState<Layer>("shared");
  const [sharing, setSharing] = useState<HTMLDivElement | null>(null);
  const [chatSlot, setChatSlot] = useState<HTMLDivElement | null>(null);
  useSharingWidth(sharing);
  const editingSecret = layer === "overlay" || layer === "manage";
  const visibleSharedEditor = useValue(
    "visible shared page",
    () => {
      if (layer === "manage") return null;
      if (
        layer === "overlay" &&
        privateEditor &&
        shared?.getCurrentPageId() !== privateEditor.getCurrentPageId()
      )
        return null;
      return shared;
    },
    [layer, privateEditor, shared],
  );
  const closeSecret = useCallback(() => {
    setLayer("unavailable");
  }, []);
  const hasSecret = layer !== "unavailable" && keeper.bootstrap.secretPass !== undefined;
  const engines = useMemo(() => textEngines().map((name) => KEY_OF[name]), []);
  const texts = useMemo(() => new StoredText(keeper, engines), [engines, keeper]);
  const secret = useMemo(() => {
    if (!hasSecret) return null;
    const secretKeeper = keeper.forSecret(closeSecret);
    return { keeper: secretKeeper, texts: new StoredText(secretKeeper, engines) };
  }, [closeSecret, engines, hasSecret, keeper]);
  const jump = useMemo(() => atom<Jump | null>("what search chose", null), []);
  // WARNING: "unavailable" is final. Leaving it would ask again for a secret pass that is gone.
  const move = useCallback(
    (next: Layer) => setLayer((current) => (current === "unavailable" ? current : next)),
    [],
  );
  const enterOverlay = useCallback(
    (editor: Editor) => {
      if (!shared) return false;
      const entered = openOverlay(shared, editor);
      move(entered ? "overlay" : "full");
      return entered;
    },
    [move, shared],
  );
  useLayoutEffect(() => {
    if (!shared || !privateEditor) return;
    if (layer === "overlay") return alignLayers(privateEditor, shared);
    if (layer === "shared" || layer === "full") return alignLayers(shared, privateEditor);
  }, [layer, privateEditor, shared]);
  const front = useCallback(
    (toSecret: boolean) => {
      jump.set(null);
      setPanel((current) => (current === "chat" ? current : null));
      if (!shared) return false;
      if (toSecret && privateEditor) return enterOverlay(privateEditor);
      if (privateEditor) carryTool(privateEditor, shared);
      move(toSecret ? "overlay" : "shared");
      return true;
    },
    [enterOverlay, jump, move, privateEditor, shared],
  );

  return (
    <SearchLayersProvider
      front={front}
      jump={jump}
      keeper={keeper}
      secret={secret}
      secretInFront={editingSecret}
    >
      <div data-board-layout>
        {secret && <div className="pointer-events-none fixed inset-0" ref={setBackground} />}
        <BackgroundSlot.Provider value={background}>
          <BoardCanvas
            panel={panel}
            setPanel={setPanel}
            active={!editingSecret}
            backdrop={layer === "overlay"}
            chatSlot={chatSlot}
            waiting={editingSecret && privateEditor === null}
            copy={copy}
            exit={exit}
            keeper={keeper}
            landing={landing}
            language={language}
            licenseKey={licenseKey}
            onEditor={landing === undefined ? setShared : undefined}
            texts={texts}
          />
        </BackgroundSlot.Provider>
        {secret !== null && (
          <BoardCanvas
            panel={panel}
            setPanel={setPanel}
            active={editingSecret}
            backdrop={!editingSecret && shared !== null}
            overlay={layer !== "manage"}
            copy={copy}
            exit={exit}
            keeper={secret.keeper}
            language={language}
            licenseKey={licenseKey}
            onEditor={(editor) => {
              if (editor && layer === "overlay" && !enterOverlay(editor)) jump.set(null);
              setPrivateEditor(editor);
            }}
            texts={secret.texts}
          />
        )}
        {landing === undefined && (
          <div data-board-sharing ref={setSharing}>
            {secret !== null && (
              <button
                aria-busy={editingSecret && privateEditor === null}
                aria-label={copy.secretLayer}
                aria-pressed={editingSecret && privateEditor !== null}
                data-secret-layer-toggle
                disabled={shared === null}
                onClick={() => front(!editingSecret)}
                title={copy.secretLayer}
                type="button"
              >
                <Icon name="Incognito" />
              </button>
            )}
            <div className="contents" ref={setChatSlot} />
            <BoardShare copy={copy} editor={visibleSharedEditor} keeper={keeper} />
          </div>
        )}
        {layer === "full" && (
          <div className="fixed top-16 left-1/2 z-60 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-xl bg-bg-secondary px-4 py-2 text-sm shadow-toast">
            <p role="status">{copy.secretLayerFull}</p>
            <button
              className="underline"
              onClick={() => {
                if (shared && privateEditor) carryTool(shared, privateEditor);
                move("manage");
              }}
              type="button"
            >
              {copy.manageSecretPages}
            </button>
          </div>
        )}
      </div>
    </SearchLayersProvider>
  );
}

function exitOf(copy: Copy, { boardsUrl, home }: Bootstrap): Exit {
  return boardsUrl === null
    ? { href: home.url, label: fill(copy.backTo, { home: home.name }) }
    : { href: boardsUrl, label: copy.myBoards };
}

function bootstrapError(copy: Copy, kind: Answer["kind"]) {
  switch (kind) {
    case "daily-server-limit":
      return copy.bootstrapDailyLimit;
    case "failed":
      return copy.bootstrapFailed;
    case "throttled":
      return copy.tooManyTries;
    case "unavailable":
      return copy.bootstrapUnavailable;
    default:
      return null;
  }
}

function Board({ copy, door, fallbackExit, first, landing, language, licenseKey }: Mount) {
  const [stage, setStage] = useState<Stage>({ kind: "loading" });

  const settle = useCallback(
    (answer: Answer) => {
      if (answer.kind === "ready") {
        const exit =
          landing !== undefined && answer.bootstrap.boardsUrl === null
            ? { href: BOARDS_SIGN_IN, label: landing.copy.signIn }
            : exitOf(copy, answer.bootstrap);
        document.title = answer.bootstrap.title;
        rememberOpened();
        // WARNING: A late renewal response must not reopen an ended board.
        const keeper = new PassKeeper(door, answer.bootstrap, (ending) =>
          setStage((current) =>
            current.kind === "ended" ? current : { ending, exit, kind: "ended" },
          ),
        );
        setStage({ exit, keeper, kind: "ready" });
      } else if (answer.kind === "name-required" || answer.kind === "name-invalid") {
        const error = answer.kind === "name-invalid" ? copy.nameInvalid : null;
        setStage({ error, kind: "name" });
      } else if (answer.kind === "gone" || answer.kind === "link-reset") {
        setStage({ ending: answer.kind, exit: fallbackExit, kind: "ended" });
      } else {
        const text = bootstrapError(copy, answer.kind) ?? copy.bootstrapFailed;
        setStage({ kind: "failed", text });
      }
    },
    [copy, door, fallbackExit, landing],
  );

  useEffect(() => {
    void first.then((answer) => settle(answer));
  }, [first, settle]);

  switch (stage.kind) {
    // WARNING: Reloading a deleted board or a reset guest link cannot restore access.
    case "ended":
      return (
        <Notice
          action={stage.exit}
          text={stage.ending === "gone" ? copy.boardGone : copy.linkReset}
        />
      );
    case "failed":
      return (
        <Notice
          action={{
            label: copy.retry,
            run: () => {
              setStage({ kind: "loading" });
              void knock(door).then(settle);
            },
          }}
          text={stage.text}
        />
      );
    case "loading":
      return (
        <>
          <BoardLoading text={copy.loading} />
          {landing && <LandingPlaceholder copy={landing.copy} />}
        </>
      );
    case "name":
      return (
        <NameForm
          copy={copy}
          error={stage.error}
          onSubmit={async (name) => {
            const answer = await knock(door, name);
            const error = bootstrapError(copy, answer.kind);
            if (error === null) settle(answer);
            else setStage({ ...stage, error });
          }}
        />
      );
    case "ready":
      return (
        <BoardNameProvider keeper={stage.keeper}>
          <ReadyBoard
            copy={copy}
            exit={stage.exit}
            keeper={stage.keeper}
            landing={landing}
            language={language}
            licenseKey={licenseKey}
          />
        </BoardNameProvider>
      );
  }
}

export function mountBoard(element: HTMLElement, mount: Mount): void {
  createRoot(element).render(
    <FeedbackProvider enabled={mount.feedback} language={mount.language}>
      <Board {...mount} />
    </FeedbackProvider>,
  );
}
