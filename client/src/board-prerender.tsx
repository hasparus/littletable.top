import { createContext, type ReactNode, use } from "react";

import { PublicBoardControls, ToolbarFrame } from "./board-frame";
import { Icon, type IconName } from "./icons";

const SIZES = ["phone", "tablet", "desktop"] as const;
type Size = (typeof SIZES)[number];

const TOOLS = ["pointer", "hand", "pencil", "text", "eraser", "note", "arrow", "frame", "media"];
// WARNING: The phone toolbar fits four tools (PHONE_TOOLBAR_FIT), whatever its width.
const PHONE_TOOLS = TOOLS.slice(0, 4);

const ui = (...names: string[]) => names.map((name) => `tlui-${name}`).join(" ");
const TLDRAW_ROOT = ["tl-container", "tl-theme__light"].join(" ");

const Sprite = createContext("");

function Glyph({ name, small = false }: { name: string; small?: boolean }) {
  const sprite = use(Sprite);
  return (
    <div
      className={ui("icon", ...(small ? ["icon__small"] : []), "button__icon")}
      style={{ mask: `url(${sprite}#${name}) center 100% / 100% no-repeat` }}
    />
  );
}

function IconButton({ disabled = false, name }: { disabled?: boolean; name: string }) {
  return (
    <button className={ui("button", "button__icon")} disabled={disabled} type="button">
      <Glyph name={name} small />
    </button>
  );
}

function ToolButton({
  children,
  extra = [],
  pressed,
}: {
  children: ReactNode;
  extra?: string[];
  pressed?: boolean;
}) {
  return (
    <button aria-pressed={pressed} className={ui("button", "button__tool", ...extra)} type="button">
      {children}
    </button>
  );
}

function StylesButton() {
  return (
    <button className={ui("button", "button__tool")} data-prerender-ink type="button">
      <Glyph name="blob" />
    </button>
  );
}

function QuickActions({ size }: { size: Size }) {
  return (
    <>
      <IconButton disabled name="undo" />
      <IconButton disabled name="redo" />
      {size !== "phone" && (
        <>
          <IconButton disabled name="trash" />
          <IconButton disabled name="duplicate" />
          <div className={ui("popover")}>
            <IconButton name="dots-vertical" />
          </div>
        </>
      )}
    </>
  );
}

function PanelButton({ name }: { name: IconName }) {
  return (
    <ToolButton>
      <Icon className="size-4.5" name={name} />
    </ToolButton>
  );
}

function Layout({ page, size }: { page: string | null; size: Size }) {
  const phone = size === "phone";
  return (
    <div className={ui("layout", ...(phone ? ["layout__mobile"] : []))} data-prerender-size={size}>
      <div className={ui("layout__top")}>
        <div className={ui("layout__top__left")}>
          <nav className={ui("menu-zone")}>
            <div className={ui("row")}>
              <IconButton name="menu" />
              <div className={ui("popover")}>
                <button
                  className={ui("button", "button__menu", "page-menu__trigger")}
                  type="button"
                >
                  <span className={ui("button__label")} data-prerender-page>
                    {page}
                  </span>
                  <Glyph name="chevron-down" small />
                </button>
              </div>
              {size === "desktop" && (
                <div className={ui("row", "toolbar")}>
                  <QuickActions size={size} />
                </div>
              )}
            </div>
          </nav>
          <div className={ui("helper-buttons")} />
        </div>
        <div className={ui("layout__top__center")} />
        <div className={ui("layout__top__right")}>
          {!phone && (
            <div data-board-style-toggle>
              <StylesButton />
            </div>
          )}
        </div>
      </div>
      <div className={ui("layout__bottom")}>
        <div className={ui("layout__bottom__main")}>
          <div className={ui("navigation-panel")}>
            <div className={ui("row", "toolbar")}>
              <button className={ui("button", "button__icon", "zoom-menu__button")} type="button">
                <span data-prerender-zoom>100%</span>
              </button>
              {size === "desktop" && <IconButton name="chevron-right" />}
            </div>
          </div>
          <ToolbarFrame compact={phone}>
            <div className={ui("main-toolbar", "main-toolbar--horizontal")}>
              <div className={ui("main-toolbar__inner")}>
                <div className={ui("main-toolbar__left")}>
                  <div className={ui("main-toolbar__extras")}>
                    {size !== "desktop" && (
                      <div className={ui("row", "toolbar", "main-toolbar__extras__controls")}>
                        <QuickActions size={size} />
                      </div>
                    )}
                  </div>
                  <div
                    className={ui(
                      "row",
                      "toolbar",
                      "main-toolbar__tools",
                      ...(phone ? ["main-toolbar__tools__mobile"] : []),
                    )}
                  >
                    <div className={ui("row")} data-prerender-tools>
                      {(phone ? PHONE_TOOLS : TOOLS).map((tool, at) => (
                        <ToolButton key={tool} pressed={at === 0}>
                          <Glyph name={`tool-${tool}`} />
                        </ToolButton>
                      ))}
                    </div>
                    <div className={ui("popover")}>
                      <ToolButton extra={["main-toolbar__overflow"]}>
                        <Glyph name="chevron-up" />
                      </ToolButton>
                    </div>
                  </div>
                </div>
                {phone && (
                  <div className={ui("main-toolbar__tools", "main-toolbar__mobile-style-panel")}>
                    <div className={ui("popover")}>
                      <StylesButton />
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div
              className={`${ui("main-toolbar__tools")} flex shrink-0`}
              data-board-toolbar-actions
            >
              <PanelButton name="MagnifyingGlass" />
              <PanelButton name="Group" />
              <PanelButton name="Dice" />
            </div>
          </ToolbarFrame>
        </div>
      </div>
    </div>
  );
}

function ChatButton({ label }: { label: string }) {
  return (
    <button
      aria-label={label}
      className="relative place-items-center"
      data-board-chat
      inert
      type="button"
    >
      <Icon name="Chat" />
    </button>
  );
}

export type BoardPrerenderProps = {
  /** The public board's link to the account; a private board shows Share instead. */
  account: { href: string; label: string } | null;
  /** The chat button's name. */
  chat: string;
  /** The current page's name, where the build knows it. */
  page: string | null;
  share: string;
  /** Where tldraw's icon sheet is served. */
  sprite: string;
};

export function BoardPrerender({ account, chat, page, share, sprite }: BoardPrerenderProps) {
  return (
    <Sprite value={sprite}>
      <div className="fixed inset-0" data-board-prerender>
        <div data-board-layout>
          <div className="fixed inset-0 overflow-hidden" data-board-shell>
            <div className="absolute inset-0 isolate" data-board-editor inert>
              <div className={TLDRAW_ROOT} data-prerender-theme>
                {SIZES.map((size) => (
                  <Layout key={size} page={page} size={size} />
                ))}
              </div>
            </div>
            {account !== null && (
              <PublicBoardControls account={account} chat={<ChatButton label={chat} />} />
            )}
          </div>
          {account === null && (
            <div data-board-sharing inert>
              <div className="contents">
                <ChatButton label={chat} />
              </div>
              <button className="px-3.5" data-prerender-share type="button">
                {share}
              </button>
            </div>
          )}
        </div>
      </div>
    </Sprite>
  );
}
