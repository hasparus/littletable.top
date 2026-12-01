import { type Editor, react } from "tldraw";

import { type BoardView, boardView } from "../../src/summon";

/** Where this editor looks: its page, the point at the middle of the screen, and the zoom. */
export function viewOf(editor: Editor) {
  const { x, y } = editor.getViewportPageBounds().center;
  return { page: editor.getCurrentPageId(), x, y, zoom: editor.getZoomLevel() } satisfies BoardView;
}

/** Moves the camera so the view's point is at the middle of this screen. */
export function showView(editor: Editor, { page, x, y, zoom }: BoardView) {
  if (editor.getCurrentPageId() !== page) editor.setCurrentPage(page);
  const { width, height } = editor.getViewportScreenBounds();
  editor.setCamera({ x: width / (2 * zoom) - x, y: height / (2 * zoom) - y, z: zoom });
}

const KEEP_AFTER_MS = 500;

function readView(key: string) {
  try {
    const kept = localStorage.getItem(key);
    if (kept === null) return null;
    const parsed: unknown = JSON.parse(kept);
    return boardView.isValid(parsed) ? parsed : null;
  } catch {
    // WARNING: A browser can block localStorage, and an old or edited value can be malformed. Open at tldraw's default view.
    return null;
  }
}

/**
 * Opens the board where this browser last looked at it, and keeps that
 * place up to date. It is private to this browser, so a new visitor
 * following the same share link starts on the first page.
 */
export function rememberView(editor: Editor, board: string) {
  const key = `board:${board}:view`;
  const kept = readView(key);
  if (kept !== null && editor.getPage(kept.page) !== undefined) showView(editor, kept);

  let pending: BoardView | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function write() {
    clearTimeout(timer);
    timer = undefined;
    if (pending === null) return;
    try {
      localStorage.setItem(key, JSON.stringify(pending));
    } catch {
      // WARNING: A browser can block localStorage. A failed write must not interrupt panning.
    }
    pending = null;
  }
  const stop = react("remember view", () => {
    const { width, height } = editor.getViewportScreenBounds();
    // WARNING: A hidden canvas measures zero, and its middle point would be wrong.
    if (width === 0 || height === 0) return;
    pending = viewOf(editor);
    timer ??= setTimeout(write, KEEP_AFTER_MS);
  });
  // WARNING: A closing tab does not wait for timers. Write the last view when the page is hidden.
  const hidden = () => {
    if (document.visibilityState === "hidden") write();
  };
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", write);
  return () => {
    stop();
    write();
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", write);
  };
}
