import { useEffect } from "react";
import { atom, TldrawUiMenuCheckboxItem, useEditor, useValue } from "tldraw";

import { useBoardUi } from "./ui";

const KEY = "text-outlines";

function readShown() {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    // WARNING: A browser can block localStorage. Show the outlines, which is tldraw's default.
    return true;
  }
}

const textOutlinesShown = atom("text outlines shown", readShown());

function setTextOutlinesShown(shown: boolean) {
  textOutlinesShown.set(shown);
  try {
    if (shown) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {
    // WARNING: A browser can block localStorage. The choice then lasts until the page closes.
  }
}

/** Marks the editor's container so board.css can remove the text outlines. */
export function TextOutlineKeeper() {
  const editor = useEditor();
  const shown = useValue(textOutlinesShown);
  useEffect(() => {
    const container = editor.getContainer();
    if (shown) delete container.dataset.textOutlines;
    else container.dataset.textOutlines = "off";
  }, [editor, shown]);
  return null;
}

/**
 * Turns tldraw's outline in the background color around text on and off.
 * The choice is private to this browser, so other people still see their own.
 */
export function TextOutlineMenuItem() {
  const { copy } = useBoardUi();
  const shown = useValue(textOutlinesShown);
  return (
    <TldrawUiMenuCheckboxItem
      checked={shown}
      id="board-text-outlines"
      label={copy.textOutlines}
      onSelect={() => setTextOutlinesShown(!shown)}
      readonlyOk
      toggle
    />
  );
}
