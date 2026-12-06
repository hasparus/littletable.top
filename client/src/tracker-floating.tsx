import { type ReactNode, useRef, useState } from "react";

import { useChatMove, type ChatSize } from "./chat-resize";
import { useAboveKeyboard } from "./keyboard-area";

export function TrackerFloating({
  title,
  close,
  closeLabel,
  children,
}: {
  title: string;
  close: () => void;
  closeLabel: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [size, setSize] = useState<ChatSize>({});
  const move = useChatMove(dialog, { size, change: setSize }, useAboveKeyboard());
  return (
    <dialog
      open
      aria-label={title}
      ref={dialog}
      data-tracker-floating=""
      style={{ left: size.left, bottom: size.bottom }}
    >
      <header>
        <h2 {...move}>{title}</h2>
        <button type="button" aria-label={closeLabel} onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
