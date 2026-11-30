import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Drawer } from "vaul";

import {
  BOARD_DIALOG,
  BOARD_DIALOG_CLOSE,
  BOARD_DIALOG_HEADER,
  BOARD_DIALOG_TITLE,
  BOARD_DRAWER,
} from "./dialog";
import { Icon } from "./icons";
import { usePhone } from "./phone";
import { enterSurface } from "./surface-entry";
import { type Panel, PANEL_ID, useBoardUi } from "./ui";

// WARNING: Small visual viewport changes can be browser chrome rather than an on-screen keyboard.
const KEYBOARD_MIN_PX = 120;
const GAP_PX = 8;

/** The space above the on-screen keyboard that a sheet may fill. */
export type KeyboardArea = { bottom: number; height: number };

/** Inline style for a sheet, with the custom properties the board's CSS reads. */
export type SheetStyle = CSSProperties & Partial<Record<`--${"chat" | "sheet"}-${string}`, string>>;

/** A length in CSS pixels, or `undefined` to leave the property unset. */
export const pixels = (value: number | undefined) =>
  value === undefined ? undefined : `${value}px`;

/** Places a sheet above the keyboard while one is open. */
export const keyboardStyle = (area: KeyboardArea | undefined): SheetStyle => ({
  "--sheet-keyboard-bottom": pixels(area?.bottom),
  "--sheet-keyboard-height": pixels(area?.height),
  maxHeight: pixels(area?.height),
});

// WARNING: The on-screen keyboard can cover the layout viewport without resizing it. Position the sheet using the visual viewport.
export function useAboveKeyboard(gap = GAP_PX) {
  const [area, setArea] = useState<KeyboardArea>();
  useEffect(() => {
    const viewport = globalThis.visualViewport;
    if (viewport === null || viewport === undefined) return;
    const measure = () => {
      const covered = globalThis.innerHeight - viewport.height;
      setArea(
        covered < KEYBOARD_MIN_PX || viewport.scale !== 1
          ? undefined
          : {
              bottom: Math.max(0, covered - viewport.offsetTop) + gap,
              height: viewport.height - 2 * gap,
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
  }, [gap]);
  return area;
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

/**
 * A floating sheet grows out of the button that opened it, takes focus and
 * gives it back, and closes on Escape unless a dialog inside it is open.
 */
export function useFloatingSurface(sheet: RefObject<HTMLElement | null>, panel: Panel) {
  const { open } = useBoardUi();

  useLayoutEffect(() => {
    const surface = sheet.current;
    if (!surface) return;
    const trigger = surface
      .closest("[data-board-layout]")
      ?.querySelector(`[aria-controls="${PANEL_ID[panel]}"]`);
    enterSurface(surface, trigger ?? null);
  }, [panel, sheet]);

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
}

/** A sheet's top row: its title or field, then the close button. */
export function SheetHeader({ children, className }: { children: ReactNode; className: string }) {
  const { copy, open } = useBoardUi();
  return (
    <header className={`${BOARD_DIALOG_HEADER} ${className}`}>
      {children}
      <button
        aria-label={copy.close}
        className={BOARD_DIALOG_CLOSE}
        onClick={() => open(null)}
        type="button"
      >
        <Icon name="Close" />
      </button>
    </header>
  );
}

function SheetBody({ children, hasField }: { children: ReactNode; hasField: boolean }) {
  return (
    <div
      className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${hasField ? "pb-2" : "px-4 pb-4"}`}
    >
      {children}
    </div>
  );
}

type SheetProps = {
  children: ReactNode;
  /** Shown where the title would be; the title then names the sheet for assistive tech. */
  field?: ReactNode;
  panel: Exclude<Panel, "chat">;
  title: string;
};

/**
 * One panel at a time. On a phone it is a drawer on the bottom edge, over
 * the toolbar, that a swipe down closes. On a wider screen it floats above
 * the toolbar it came from, and tldraw's menus keep the corners.
 */
export function Sheet(props: SheetProps) {
  const phone = usePhone();
  return phone ? <DrawerSheet {...props} /> : <FloatingSheet {...props} />;
}

function FloatingSheet({ children, field, panel, title }: SheetProps) {
  const heading = useId();
  const sheet = useRef<HTMLElement>(null);
  const keyboardArea = useAboveKeyboard();
  const hasField = field !== undefined;
  useFloatingSurface(sheet, panel);

  return (
    <section
      aria-label={hasField ? title : undefined}
      aria-labelledby={hasField ? undefined : heading}
      className={`${BOARD_DIALOG} z-50 flex flex-col sm:w-88 ${hasField ? "gap-2 px-2 pt-2" : ""}`}
      id={PANEL_ID[panel]}
      ref={sheet}
      role="dialog"
      style={keyboardStyle(keyboardArea)}
      tabIndex={-1}
    >
      <SheetHeader className={hasField ? "" : "py-1 pr-1 pl-4"}>
        {field ?? (
          <h2 className={BOARD_DIALOG_TITLE} id={heading} tabIndex={-1}>
            {title}
          </h2>
        )}
      </SheetHeader>
      <SheetBody hasField={hasField}>{children}</SheetBody>
    </section>
  );
}

// WARNING: Vaul writes its own height and bottom when the keyboard moves. These win, so useAboveKeyboard alone places the drawer and later results are not clipped.
const KEYBOARD_PLACED = "h-auto! bottom-(--sheet-keyboard-bottom,0px)!";

// WARNING: Safari pans the page under a fixed sheet when its field takes focus. Vaul's modal drawer stops that.
function DrawerSheet({ children, field, panel, title }: SheetProps) {
  const { open } = useBoardUi();
  const sheet = useRef<HTMLDivElement>(null);
  const keyboardArea = useAboveKeyboard(0);
  const hasField = field !== undefined;
  useFocusOnOpen(sheet);

  return (
    <Drawer.Root
      onOpenChange={(next) => {
        if (!next) open(null);
      }}
      open
    >
      <Drawer.Overlay className="fixed inset-0 z-40 bg-ink/20" />
      <Drawer.Content
        aria-describedby={undefined}
        className={`${BOARD_DRAWER} ${KEYBOARD_PLACED} z-50 flex flex-col ${hasField ? "gap-2 px-2" : ""}`}
        id={PANEL_ID[panel]}
        onEscapeKeyDown={(event) => {
          const inner = document.querySelector<HTMLDialogElement>("dialog:modal");
          if (inner === null) return;
          event.preventDefault();
          inner.close();
        }}
        ref={sheet}
        style={keyboardStyle(keyboardArea)}
      >
        <Drawer.Handle className="my-2 shrink-0" />
        <SheetHeader className={`shrink-0 ${hasField ? "" : "pr-1 pl-4"}`}>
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
        </SheetHeader>
        <SheetBody hasField={hasField}>{children}</SheetBody>
      </Drawer.Content>
    </Drawer.Root>
  );
}
