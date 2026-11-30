import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Drawer } from "vaul";

import { ChatResize, type ChatSize, useChatMove } from "./chat-resize";
import {
  BOARD_DIALOG,
  BOARD_DIALOG_CLOSE,
  BOARD_DIALOG_HEADER,
  BOARD_DIALOG_TITLE,
} from "./dialog";
import { Icon } from "./icons";
import { enterSurface } from "./surface-entry";
import { type Panel, PANEL_ID, useBoardUi } from "./ui";

// WARNING: Small visual viewport changes can be browser chrome rather than an on-screen keyboard.
const KEYBOARD_MIN_PX = 120;
const GAP_PX = 8;

type SheetStyle = CSSProperties & Partial<Record<`--${"chat" | "sheet"}-${string}`, string>>;

const pixels = (value: number | undefined) => (value === undefined ? undefined : `${value}px`);

// WARNING: The on-screen keyboard can cover the layout viewport without resizing it. Position the sheet using the visual viewport.
function useAboveKeyboard() {
  const [area, setArea] = useState<{ bottom: number; height: number }>();
  useEffect(() => {
    const viewport = globalThis.visualViewport;
    if (viewport === null || viewport === undefined) return;
    const measure = () => {
      const covered = globalThis.innerHeight - viewport.height;
      setArea(
        covered < KEYBOARD_MIN_PX || viewport.scale !== 1
          ? undefined
          : {
              bottom: Math.max(0, covered - viewport.offsetTop) + GAP_PX,
              height: viewport.height - 2 * GAP_PX,
            },
      );
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, []);
  return area;
}

// WARNING: Keep this aligned with Tailwind's sm breakpoint, where the sheets stop being drawers.
const phoneQuery = "(width < 40rem)";
function subscribeToPhone(listener: () => void) {
  const phone = matchMedia(phoneQuery);
  phone.addEventListener("change", listener);
  return () => phone.removeEventListener("change", listener);
}
const usePhone = () =>
  useSyncExternalStore(
    subscribeToPhone,
    () => matchMedia(phoneQuery).matches,
    () => false,
  );

/**
 * One panel at a time. On a phone it is a drawer on the bottom edge, over
 * the toolbar, that a swipe down closes; chat still floats above the bar.
 * On a wider screen it floats above the toolbar it came from, and tldraw's
 * menus keep the corners. A sheet with a `field` shows it where the title
 * would be, and keeps the title as its name.
 */
export function Sheet({
  chatResize,
  children,
  field,
  panel,
  title,
}: {
  chatResize?: { change: (size: ChatSize) => void; size: ChatSize };
  children: ReactNode;
  field?: ReactNode;
  panel: Panel;
  title: string;
}) {
  const phone = usePhone();
  if (phone && chatResize === undefined) {
    return (
      <PhoneSheet field={field} panel={panel} title={title}>
        {children}
      </PhoneSheet>
    );
  }
  return (
    <FloatingSheet chatResize={chatResize} field={field} panel={panel} title={title}>
      {children}
    </FloatingSheet>
  );
}

function FloatingSheet({
  chatResize,
  children,
  field,
  panel,
  title,
}: {
  chatResize?: { change: (size: ChatSize) => void; size: ChatSize };
  children: ReactNode;
  field?: ReactNode;
  panel: Panel;
  title: string;
}) {
  const { copy, open } = useBoardUi();
  const heading = useId();
  const sheet = useRef<HTMLElement>(null);
  const keyboardArea = useAboveKeyboard();
  const move = useChatMove(sheet, chatResize, keyboardArea);
  const hasField = field !== undefined;
  const isChat = panel === "chat";
  const { height, width, left, bottom } = chatResize?.size ?? {};
  const keyboardHeight = pixels(keyboardArea?.height);
  const style: SheetStyle = {
    "--sheet-keyboard-bottom": pixels(keyboardArea?.bottom),
    "--sheet-keyboard-height": keyboardHeight,
    maxHeight: keyboardHeight,
    "--chat-height": pixels(height),
    "--chat-left": pixels(left),
    "--chat-bottom": pixels(bottom),
    "--chat-width": pixels(width),
  };

  useLayoutEffect(() => {
    const surface = sheet.current;
    if (!surface) return;
    const trigger = surface
      .closest("[data-board-layout]")
      ?.querySelector(`[aria-controls="${PANEL_ID[panel]}"]`);
    enterSurface(surface, trigger ?? null);
  }, [panel]);

  useFocusOnOpen(sheet);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog:modal")
      )
        open(null);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);

  return (
    <>
      <div
        aria-hidden="true"
        className={`${SCRIM} sm:hidden`}
        data-sheet-scrim
        onClick={() => open(null)}
      />
      <section
        aria-label={hasField ? title : undefined}
        aria-labelledby={hasField ? undefined : heading}
        className={`${BOARD_DIALOG} z-50 flex flex-col ${isChat ? "" : "sm:w-88"} ${hasField ? "gap-2 p-2" : ""}`}
        data-chat-size={isChat ? (height === undefined ? "natural" : "fixed") : undefined}
        id={PANEL_ID[panel]}
        ref={sheet}
        role="dialog"
        style={style}
        tabIndex={-1}
      >
        {chatResize && <ChatResize sheet={sheet} {...chatResize} />}
        <header
          className={`${BOARD_DIALOG_HEADER} ${hasField ? "" : "py-1 pr-1 pl-4"} ${isChat ? "shrink-0 border-b border-border" : ""}`}
        >
          {field ?? (
            <h2 className={BOARD_DIALOG_TITLE} id={heading} tabIndex={-1} {...move}>
              {title}
            </h2>
          )}
          <button
            aria-label={copy.close}
            className={BOARD_DIALOG_CLOSE}
            onClick={() => open(null)}
            type="button"
          >
            <Icon name="Close" />
          </button>
        </header>
        <div
          className={
            isChat
              ? "flex min-h-0 flex-1 flex-col"
              : `min-h-0 flex-1 overflow-y-auto overscroll-contain ${hasField ? "" : "px-4 pb-4"}`
          }
        >
          {children}
        </div>
      </section>
    </>
  );
}

function useFocusOnOpen(sheet: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = sheet.current?.querySelector<HTMLElement>("[data-autofocus]");
    (first ?? sheet.current?.querySelector<HTMLElement>("h2") ?? sheet.current)?.focus({
      preventScroll: true,
    });
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [sheet]);
}

// WARNING: tldraw's licence needs its mark in the toolbar row visible and clickable, so the scrim stops above that row.
const SCRIM =
  "fixed inset-x-0 top-0 bottom-[max(var(--board-sheet-bottom),calc(max(4px,env(safe-area-inset-bottom))+52px))] z-40 bg-ink/20";

// WARNING: Vaul fixes the drawer's height when the keyboard opens, which would clip results that arrive later.
const PHONE_SHEET =
  "fixed right-(--board-toolbar-right) bottom-0 left-(--board-left) z-50 flex h-auto! max-h-[85dvh] flex-col rounded-t-2xl bg-bg-secondary pb-[env(safe-area-inset-bottom)] text-foreground shadow-sheet ring-1 ring-border outline-none [&_button:enabled]:cursor-pointer";

// WARNING: Safari pans the page under a fixed sheet when its field takes focus; Vaul stops that and keeps the drawer above the keyboard.
function PhoneSheet({
  children,
  field,
  panel,
  title,
}: {
  children: ReactNode;
  field?: ReactNode;
  panel: Panel;
  title: string;
}) {
  const { copy, open } = useBoardUi();
  const sheet = useRef<HTMLDivElement>(null);
  const keyboardArea = useAboveKeyboard();
  const hasField = field !== undefined;
  useFocusOnOpen(sheet);

  return (
    <Drawer.Root
      onOpenChange={(next) => {
        if (!next) open(null);
      }}
      open
    >
      <Drawer.Overlay className={SCRIM} />
      <Drawer.Content
        aria-describedby={undefined}
        className={`${PHONE_SHEET} ${hasField ? "gap-2 px-2" : ""}`}
        id={PANEL_ID[panel]}
        onEscapeKeyDown={(event) => {
          const inner = document.querySelector<HTMLDialogElement>("dialog:modal");
          if (inner === null) return;
          event.preventDefault();
          inner.close();
        }}
        ref={sheet}
        style={{ maxHeight: pixels(keyboardArea?.height) }}
      >
        <Drawer.Handle className="my-2 shrink-0" />
        <header className={`${BOARD_DIALOG_HEADER} shrink-0 ${hasField ? "" : "pr-1 pl-4"}`}>
          {hasField ? (
            <>
              <Drawer.Title className="sr-only">{title}</Drawer.Title>
              {field}
            </>
          ) : (
            <Drawer.Title className={BOARD_DIALOG_TITLE} tabIndex={-1}>
              {title}
            </Drawer.Title>
          )}
          <button
            aria-label={copy.close}
            className={BOARD_DIALOG_CLOSE}
            onClick={() => open(null)}
            type="button"
          >
            <Icon name="Close" />
          </button>
        </header>
        <div
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${hasField ? "pb-2" : "px-4 pb-4"}`}
        >
          {children}
        </div>
      </Drawer.Content>
    </Drawer.Root>
  );
}
