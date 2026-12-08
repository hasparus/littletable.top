import { useMemo, useState } from "react";
import {
  ArrowToolbarItem,
  AssetToolbarItem,
  DefaultActionsMenu,
  DefaultColorStyle,
  DefaultContextMenu,
  DefaultContextMenuContent,
  DefaultMainMenu,
  DefaultMainMenuContent,
  DefaultQuickActions,
  DefaultStylePanel,
  DefaultToolbar,
  DrawToolbarItem,
  EllipseToolbarItem,
  EraserToolbarItem,
  FrameToolbarItem,
  getColorValue,
  HandToolbarItem,
  HighlightToolbarItem,
  LaserToolbarItem,
  LineToolbarItem,
  NoteToolbarItem,
  PORTRAIT_BREAKPOINT,
  RectangleToolbarItem,
  SelectToolbarItem,
  StarToolbarItem,
  TextToolbarItem,
  ToolbarItem,
  type TLComponents,
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiMenuActionItem,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  type TLUiContextMenuProps,
  type TLUiStylePanelProps,
  TriangleToolbarItem,
  UndoRedoGroup,
  useBreakpoint,
  useEditor,
  useRelevantStyles,
  useTranslation,
  useValue,
} from "tldraw";

import { DOC_TYPE } from "../../src/board-schema";
import { BoardBackgroundMenu } from "./board-background";
import { BoardFileMenuItems } from "./board-files";
import { ToolbarFrame } from "./board-frame";
import { RenameBoardItem } from "./board-name";
import { useFeedback } from "./feedback";
import { leaveTo } from "./framed";
import { FoundHighlight } from "./highlight";
import { Icon, type IconName } from "./icons";
import { usePresent } from "./people";
import { spotUnderPointer } from "./ping-spots";
import { PingLayer } from "./pings";
import { PinMenuItems } from "./pins";
import { placeName, removePlace } from "./places";
import { PHONE_TOOLBAR_FIT, TOOLBAR_FIT } from "./toolbar-fit";
import { type Panel, PANEL_ID, useBoardUi } from "./ui";

function BoardTools() {
  return (
    <>
      <HandToolbarItem />
      <SelectToolbarItem />
      <DrawToolbarItem />
      <TextToolbarItem />
      <EraserToolbarItem />
      <NoteToolbarItem />
      <ArrowToolbarItem />
      <FrameToolbarItem />
      <AssetToolbarItem />
      <RectangleToolbarItem />
      <EllipseToolbarItem />
      <TriangleToolbarItem />
      <StarToolbarItem />
      <LineToolbarItem />
      <HighlightToolbarItem />
      <LaserToolbarItem />
      <ToolbarItem tool={DOC_TYPE} />
    </>
  );
}

function PanelButton({
  badge,
  icon,
  label,
  panel,
}: {
  badge?: number;
  icon: IconName;
  label: string;
  panel: Panel;
}) {
  const ui = useBoardUi();
  const expanded = ui.panel === panel;
  return (
    <TldrawUiButton
      aria-controls={expanded ? PANEL_ID[panel] : undefined}
      aria-expanded={expanded}
      data-board-panel={panel}
      isActive={expanded}
      onClick={() => ui.open(expanded ? null : panel)}
      title={label}
      type="tool"
    >
      <Icon className="size-4.5" name={icon} />
      {badge !== undefined && badge > 1 && (
        <span
          aria-hidden="true"
          className="absolute! top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-foreground-muted px-1 text-[0.625rem] leading-none font-bold text-white tabular-nums dark:bg-foreground-secondary dark:text-background"
        >
          {badge}
        </span>
      )}
    </TldrawUiButton>
  );
}

const usePhone = () => useBreakpoint() < PORTRAIT_BREAKPOINT.TABLET_SM;

const UNSTYLED_TOOLS = ["hand", "zoom", "eraser", "laser"];

function BoardQuickActions() {
  const editor = useEditor();
  const phone = usePhone();
  const selected = useValue("has selection", () => editor.getSelectedShapeIds().length > 0, [
    editor,
  ]);
  if (!phone) return <DefaultQuickActions />;
  return (
    <DefaultQuickActions>
      <UndoRedoGroup />
      {selected && <TldrawUiMenuActionItem actionId="delete" />}
    </DefaultQuickActions>
  );
}

// WARNING: A popover closes on any click outside it, so on a desktop the styles fold and unfold in place instead.
function DesktopStyles(props: TLUiStylePanelProps) {
  const editor = useEditor();
  const msg = useTranslation();
  const [unfolded, setUnfolded] = useState(false);
  const color = useRelevantStyles()?.get(DefaultColorStyle);
  const ink = useValue(
    "ink of the next stroke",
    () => {
      const colors = editor.getCurrentTheme().colors[editor.getColorMode()];
      return getColorValue(colors, color?.type === "shared" ? color.value : "black", "solid");
    },
    [color, editor],
  );
  const idle = useValue("tool without styles", () => editor.isInAny(...UNSTYLED_TOOLS), [editor]);
  return (
    <>
      <div data-board-style-toggle>
        <TldrawUiButton
          aria-expanded={unfolded}
          disabled={idle}
          onClick={() => setUnfolded((was) => !was)}
          style={{ color: idle ? "var(--tl-color-muted-1)" : ink }}
          title={msg("style-panel.title")}
          type="tool"
        >
          <TldrawUiButtonIcon icon={!idle && color?.type === "mixed" ? "mixed" : "blob"} />
        </TldrawUiButton>
      </div>
      {unfolded && <DefaultStylePanel {...props} />}
    </>
  );
}

// WARNING: tldraw's phone button renders this again with isMobile; without that branch it nests itself.
function BoardStylePanel(props: TLUiStylePanelProps) {
  return props.isMobile ? <DefaultStylePanel {...props} /> : <DesktopStyles {...props} />;
}

function BoardActionsMenu() {
  return usePhone() ? null : <DefaultActionsMenu />;
}

// WARNING: Reserve the toolbar's right edge for tldraw's licence watermark.
function BoardToolbar() {
  const { copy, editor, person } = useBoardUi();
  const compact = usePhone();
  const people = usePresent(editor).filter(({ id }) => id !== person.id).length + 1;
  return (
    <ToolbarFrame compact={compact}>
      <DefaultToolbar {...(compact ? PHONE_TOOLBAR_FIT : TOOLBAR_FIT)}>
        <BoardTools />
      </DefaultToolbar>
      {/* oxlint-disable-next-line better-tailwindcss/no-unknown-classes -- the drawing toolbar's tldraw surface */}
      <div className="tlui-main-toolbar__tools flex shrink-0" data-board-toolbar-actions>
        <PanelButton icon="MagnifyingGlass" label={copy.search} panel="search" />
        <PanelButton badge={people} icon="Group" label={copy.people} panel="people" />
        <PanelButton icon="Dice" label={copy.dice} panel="dice" />
      </div>
    </ToolbarFrame>
  );
}

function PlaceMenuItems() {
  const editor = useEditor();
  const { copy, open, setNaming } = useBoardUi();
  const only = useValue(
    "only selected shape",
    () => {
      const shapes = editor.getSelectedShapes();
      return shapes.length === 1 ? shapes[0]! : null;
    },
    [editor],
  );
  if (only === null) return null;
  const isPlace = placeName(only) !== null;
  return (
    <TldrawUiMenuGroup id="board-places">
      {isPlace ? (
        <TldrawUiMenuItem
          id="board-remove-place"
          label={copy.removePlace}
          onSelect={() => removePlace(editor, only.id)}
        />
      ) : (
        <TldrawUiMenuItem
          id="board-add-place"
          label={copy.addToPlaces}
          onSelect={() => {
            setNaming(only.id);
            open("search");
          }}
        />
      )}
    </TldrawUiMenuGroup>
  );
}

export function BoardMainMenu({ hideExit = false }: { hideExit?: boolean }) {
  const { canPlaceGizmos, copy, exit, open, person } = useBoardUi();
  const feedback = useFeedback();
  const editor = useEditor();
  return (
    <DefaultMainMenu>
      {!hideExit && (
        <TldrawUiMenuGroup id="board-exit">
          <RenameBoardItem />
          <TldrawUiMenuItem
            id="board-exit"
            label={exit.label}
            onSelect={() => leaveTo(exit.href)}
          />
        </TldrawUiMenuGroup>
      )}
      {canPlaceGizmos && (
        <TldrawUiMenuGroup id="board-gizmos">
          <TldrawUiMenuItem id="open-gizmos" label={copy.gizmos} onSelect={() => open("gizmos")} />
        </TldrawUiMenuGroup>
      )}
      <BoardFileMenuItems />
      <BoardBackgroundMenu />
      <DefaultMainMenuContent />
      {feedback !== null && (
        <TldrawUiMenuGroup id="board-feedback">
          <TldrawUiMenuItem
            id="send-feedback"
            label={feedback.label}
            onSelect={() =>
              feedback.open(
                { role: person.id.startsWith("g:") ? "guest" : "member", screen: "board" },
                // WARNING: Return focus to the trigger because tldraw unmounts the selected item when the menu closes.
                editor
                  .getContainer()
                  .querySelector<HTMLElement>('[data-testid="main-menu.button"]'),
              )
            }
          />
        </TldrawUiMenuGroup>
      )}
    </DefaultMainMenu>
  );
}

function PingMenuItem() {
  const editor = useEditor();
  const { copy, pings } = useBoardUi();
  // WARNING: Read the spot as the menu opens; choosing an item moves the pointer onto the menu.
  const spot = useMemo(() => spotUnderPointer(editor), [editor]);
  if (pings === undefined) return null;
  return (
    <TldrawUiMenuGroup id="board-ping">
      <TldrawUiMenuItem
        id="board-ping"
        label={copy.pingHere}
        onSelect={() => void pings.send(spot)}
      />
    </TldrawUiMenuGroup>
  );
}

function BoardInFront() {
  return (
    <>
      <FoundHighlight />
      <PingLayer />
    </>
  );
}

function BoardContextMenu(props: TLUiContextMenuProps) {
  return (
    <DefaultContextMenu {...props}>
      <PingMenuItem />
      <PinMenuItems />
      <PlaceMenuItems />
      <DefaultContextMenuContent />
    </DefaultContextMenu>
  );
}

export const components: TLComponents = {
  ActionsMenu: BoardActionsMenu,
  ContextMenu: BoardContextMenu,
  InFrontOfTheCanvas: BoardInFront,
  MainMenu: () => <BoardMainMenu />,
  QuickActions: BoardQuickActions,
  SharePanel: null,
  StylePanel: BoardStylePanel,
  Toolbar: BoardToolbar,
  TopPanel: null,
};
