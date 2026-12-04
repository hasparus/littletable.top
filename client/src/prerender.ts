const OPENED_KEY = "board.opened";
const pageKey = () => `board.page:${location.pathname.replace(/\/$/u, "")}`;

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    // WARNING: A browser can block localStorage. The prerender then shows nothing private to this browser.
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // WARNING: A browser can block localStorage. A failed write must not interrupt the board.
  }
}

const prerender = () => document.querySelector<HTMLElement>("[data-board-prerender]");

/**
 * Fills in what only the browser knows. A hosted page is served as built, with
 * the interface in a template: it shows only where a board has opened before,
 * because a new guest meets the name form first.
 */
export function preparePrerender({ dark, share }: { dark: boolean; share: string }) {
  const kept = document.querySelector<HTMLTemplateElement>("template[data-board-prerender]");
  if (kept !== null) {
    if (read(OPENED_KEY) === null) kept.remove();
    else kept.replaceWith(kept.content);
  }
  const shell = prerender();
  if (shell === null) return;
  if (dark) {
    shell
      .querySelector("[data-prerender-theme]")
      ?.classList.replace("tl-theme__light", "tl-theme__dark");
  }
  for (const label of shell.querySelectorAll("[data-prerender-share]")) label.textContent = share;
  const page = read(pageKey());
  if (page === null) return;
  for (const label of shell.querySelectorAll("[data-prerender-page]:empty")) {
    label.textContent = page;
  }
}

/** A board opened here, so the next visit can show its interface at once. */
export function rememberOpened() {
  write(OPENED_KEY, "1");
}

/** The page this browser looks at on this board, for the next visit's page menu. */
export function rememberPageName(name: string) {
  write(pageKey(), name);
}

/** The live top-right controls have mounted over the prerendered ones. */
export function handOverControls() {
  const shown = prerender();
  if (shown !== null) shown.dataset["handedOver"] = "controls";
}

/** The live interface has mounted, or the page shows something else. */
export function dropPrerender() {
  prerender()?.remove();
}
