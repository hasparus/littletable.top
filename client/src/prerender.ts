const OPENED_KEY = "board.opened";
const PAGES_KEY = "board.pages";
const PAGES_KEPT = 20;
const boardPath = () => location.pathname.replace(/\/$/u, "");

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

type PageName = { board: string; name: string };

// WARNING: A page name must stay on one line here. A tab ends the board's path and a line break ends the entry.
const oneLine = (name: string) => name.replaceAll(/\s+/gu, " ");

function readPageNames() {
  return (read(PAGES_KEY) ?? "").split("\n").flatMap((line) => {
    const tab = line.indexOf("\t");
    return tab === -1
      ? []
      : [
          {
            board: line.slice(0, tab),
            name: line.slice(tab + 1),
          } satisfies PageName,
        ];
  });
}

/** Puts the board's page name last, and drops the boards opened longest ago. */
export function withPageName(names: PageName[], board: string, name: string) {
  const others = names.filter((kept) => kept.board !== board);
  return [...others, { board, name: oneLine(name) } satisfies PageName].slice(-PAGES_KEPT);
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
  const board = boardPath();
  const page = readPageNames().find((kept) => kept.board === board)?.name;
  if (page === undefined) return;
  for (const label of shell.querySelectorAll("[data-prerender-page]:empty")) {
    label.textContent = page;
  }
}

/** A board opened here, so the next visit can show its interface at once. */
export function rememberOpened() {
  write(OPENED_KEY, "1");
}

/**
 * The page this browser looks at on this board, for the next visit's page
 * menu. One bounded list holds every board, so the browser does not keep a
 * value for each board it ever opened.
 */
export function rememberPageName(name: string) {
  const names = withPageName(readPageNames(), boardPath(), name);
  write(PAGES_KEY, names.map((kept) => `${kept.board}\t${kept.name}`).join("\n"));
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
