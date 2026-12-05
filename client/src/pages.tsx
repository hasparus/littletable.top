import { useEffect } from "react";
import { type Editor, type TLPageId, useEditor, useToasts, useValue } from "tldraw";

import { type Copy, fill } from "./copy";
import { rememberPageName } from "./prerender";
import { rememberView } from "./view";

/**
 * Pages are tldraw's own records, so the page menu, sync and undo are
 * tldraw's; the board only says where each page's places and people are,
 * and only once there is more than one page to tell apart.
 */
export function usePageNames(editor: Editor | null): Map<TLPageId, string> | null {
  return useValue(
    "page names",
    () => {
      const pages = editor?.getPages() ?? [];
      return pages.length > 1 ? new Map(pages.map((page) => [page.id, page.name])) : null;
    },
    [editor],
  );
}

function noticeDeletedPage(editor: Editor, say: (gone: string, page: string) => void): () => void {
  let gone: string | null = null;
  const before = editor.sideEffects.registerBeforeDeleteHandler("page", (page, source) => {
    if (source === "remote" && page.id === editor.getCurrentPageId()) gone = page.name;
  });
  const after = editor.sideEffects.registerAfterDeleteHandler("page", () => {
    if (gone === null) return;
    say(gone, editor.getCurrentPage().name);
    gone = null;
  });
  return () => {
    before();
    after();
  };
}

export function PageKeeper({ board, copy }: { board: string; copy: Copy }) {
  const editor = useEditor();
  const { addToast } = useToasts();
  useEffect(() => rememberView(editor, board), [board, editor]);
  const page = useValue("current page name", () => editor.getCurrentPage().name, [editor]);
  useEffect(() => rememberPageName(page), [page]);
  useEffect(
    () =>
      noticeDeletedPage(editor, (gone, page) =>
        addToast({ severity: "info", title: fill(copy.pageDeleted, { gone, page }) }),
      ),
    [addToast, copy, editor],
  );
  return null;
}
