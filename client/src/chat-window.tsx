import { type ReactNode, useId, useRef } from "react";

import { ChatResize, type ChatSize, useChatMove } from "./chat-resize";
import { BOARD_DIALOG, BOARD_DIALOG_TITLE } from "./dialog";
import { keyboardStyle, pixels, type SheetStyle, useAboveKeyboard } from "./keyboard-area";
import { SheetHeader, useFloatingSurface } from "./sheet";
import { PANEL_ID, useBoardUi } from "./ui";

/**
 * Chat floats above the toolbar on every screen. On a wider screen it can
 * be moved by its title and resized from any edge; on a phone, from the top.
 */
export function ChatWindow({
  children,
  layout,
  title,
}: {
  children: ReactNode;
  layout: { change: (size: ChatSize) => void; size: ChatSize };
  title: string;
}) {
  const { open } = useBoardUi();
  const heading = useId();
  const sheet = useRef<HTMLDialogElement>(null);
  const keyboardArea = useAboveKeyboard();
  const move = useChatMove(sheet, layout, keyboardArea);
  const { height, width, left, bottom } = layout.size;
  const style: SheetStyle = {
    ...keyboardStyle(keyboardArea),
    "--chat-height": pixels(height),
    "--chat-left": pixels(left),
    "--chat-bottom": pixels(bottom),
    "--chat-width": pixels(width),
  };
  useFloatingSurface(sheet, "chat");

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-x-0 top-0 bottom-[max(var(--board-sheet-bottom),calc(max(4px,env(safe-area-inset-bottom))+52px))] z-40 bg-ink/20 sm:hidden"
        data-sheet-scrim
        onClick={() => open(null)}
      />
      <dialog
        aria-labelledby={heading}
        className={`${BOARD_DIALOG} z-50 flex size-auto flex-col`}
        data-chat-size={height === undefined ? "natural" : "fixed"}
        id={PANEL_ID.chat}
        open
        ref={sheet}
        style={style}
        tabIndex={-1}
      >
        <ChatResize sheet={sheet} {...layout} />
        <SheetHeader className="shrink-0 border-b border-border py-1 pr-1 pl-4">
          <h2 className={BOARD_DIALOG_TITLE} id={heading} tabIndex={-1} {...move}>
            {title}
          </h2>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </dialog>
    </>
  );
}
