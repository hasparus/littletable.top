import type { CSSProperties, ReactNode } from "react";

import { Icon } from "./icons";

const TOOL_PITCH_PX = 44;
// WARNING: tldraw also shows the last tool picked from More, so n fitted tools take n + 2 buttons.
export const toolbarWidth = (items: number) => (items + 2) * TOOL_PITCH_PX + 4;
export const TOOLBAR_FIT = {
  maxItems: 8,
  maxSizePx: toolbarWidth(8),
  minItems: 1,
  minSizePx: toolbarWidth(1),
};
export const PHONE_TOOLBAR_FIT = { ...TOOLBAR_FIT, maxItems: 4, minItems: 4 };

const TOOLBAR_STYLE: CSSProperties & Record<"--board-toolbar-basis", string> = {
  "--board-toolbar-basis": `${TOOLBAR_FIT.maxSizePx}px`,
};

/** The bottom row: tldraw's tools, then the board's own panel buttons. */
export function ToolbarFrame({ children, compact }: { children: ReactNode; compact: boolean }) {
  return (
    <div
      className="flex w-full min-w-0 grow-2 items-end sm:justify-center [&>.tlui-main-toolbar]:min-w-0 [&>.tlui-main-toolbar]:grow [&>.tlui-main-toolbar]:basis-0 sm:[&>.tlui-main-toolbar]:justify-end sm:[&>.tlui-main-toolbar]:grow-0 sm:[&>.tlui-main-toolbar]:basis-(--board-toolbar-basis)"
      data-board-toolbar={compact ? "compact" : ""}
      style={TOOLBAR_STYLE}
    >
      {children}
    </div>
  );
}

/** The public board's top-right row: Chat, the source code, and the way to the account. */
export function PublicBoardControls({
  account,
  chat,
}: {
  account: { href: string; label: string };
  chat: ReactNode;
}) {
  return (
    <div className="absolute z-10 flex gap-1" data-public-board-controls>
      {chat}
      <a
        aria-label="Source code on GitHub"
        data-public-board-github
        href="https://github.com/hasparus/littletable.top"
        title="Source code on GitHub"
      >
        <Icon name="GitHub" />
      </a>
      <a data-public-board-account href={account.href}>
        {account.label}
      </a>
    </div>
  );
}
