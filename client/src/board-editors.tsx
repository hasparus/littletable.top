import { getAssetUrlsByImport } from "@tldraw/assets/imports.vite";
import { type Ref, useEffect, useLayoutEffect, useMemo } from "react";
import {
  type Editor,
  EmbedShapeUtil,
  Tldraw,
  type TLStoreWithStatus,
  useEditor,
  useValue,
} from "tldraw";

import type { PublicLanding } from "./public-landing";

import { BoardBackground } from "./board-background";
import { DocTool, docOverrides, DocUtil } from "./board-docs";
import { BoardFileHandlers } from "./board-files";
import { BoardLoading } from "./board-loading";
import { BoardMainMenu, components } from "./chrome";
import { type DeckActions, DeckContext } from "./deck";
import { DeckImageUtil } from "./deck-piece";
import { EMBEDS } from "./embeds";
import { MEDIA_PROPS } from "./file-flows";
import { GizmoGeoUtil } from "./gizmo-geo";
import { boardThemes, inkOverrides, orderInkSwatches } from "./ink";
import { fitPublicBoardIntro } from "./landing-preview";
import { PageKeeper } from "./pages";
import { BoardArrowShapeUtil, BoardDrawShapeUtil, BoardGeoShapeUtil } from "./pattern-shapes";
import { dropPrerender } from "./prerender";
import { PublicArrowBindingUtil, rememberExistingArrows } from "./public-arrow-bindings";
import { PublicBoardIntro, PublicPageDeleteGuard } from "./public-landing";
import { publicLandingPage } from "./public-landing-page";
import { useBoardUi } from "./ui";

// WARNING: Keep tldraw fonts, icons, and translations local because the Content-Security-Policy blocks other hosts.
const assetUrls = getAssetUrlsByImport();

function ThemeKeeper() {
  const editor = useEditor();
  const dark = useValue("dark mode", () => editor.user.getIsDarkMode(), [editor]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  return null;
}

function PrerenderHandOver() {
  useLayoutEffect(dropPrerender, []);
  return null;
}

const BASE_UTILS = [EmbedShapeUtil.configure({ embedDefinitions: EMBEDS }), DeckImageUtil, DocUtil];
const SHAPE_UTILS = [...BASE_UTILS, GizmoGeoUtil];
const TOOLS = [DocTool];
const OVERRIDES = [docOverrides, inkOverrides];

const LANDING_SHAPE_UTILS = [
  ...BASE_UTILS,
  BoardArrowShapeUtil,
  BoardDrawShapeUtil,
  BoardGeoShapeUtil,
];

const PUBLIC_BINDING_UTILS = [PublicArrowBindingUtil];
const PUBLIC_EDITOR_OPTIONS = { maxPages: 1 };

export function BoardEditors({
  active,
  editorLayerRef,
  overlay,
  showUi,
  landing,
  licenseKey,
  onEditor,
  secret,
  store,
  deck,
}: {
  active: boolean;
  editorLayerRef: Ref<HTMLDivElement>;
  overlay: boolean;
  showUi: boolean;
  landing?: PublicLanding;
  licenseKey: string;
  onEditor: (editor: Editor | null) => void;
  secret: boolean;
  store: TLStoreWithStatus;
  deck?: DeckActions;
}) {
  const { board, copy, locale: language } = useBoardUi();
  const canvasComponents = useMemo(() => {
    const LoadingScreen = () => <BoardLoading text={copy.loading} />;
    return landing === undefined
      ? { ...components, Background: overlay ? null : BoardBackground, LoadingScreen }
      : {
          ...components,
          Background: () => (
            <>
              <BoardBackground />
              <PublicBoardIntro {...landing} />
            </>
          ),
          LoadingScreen,
          MainMenu: () => <BoardMainMenu hideExit />,
          PageMenu: null,
        };
  }, [copy.loading, overlay, landing]);

  // WARNING: Keep the foreground editor isolated so tldraw's z-index 300 UI cannot cover the board's sheets.
  return (
    <div
      className="absolute inset-0 isolate"
      data-board-editor
      inert={!active}
      ref={editorLayerRef}
    >
      <DeckContext.Provider value={deck}>
        <Tldraw
          {...MEDIA_PROPS}
          assetUrls={assetUrls}
          autoFocus={active}
          bindingUtils={landing === undefined ? undefined : PUBLIC_BINDING_UTILS}
          colorScheme="system"
          components={canvasComponents}
          hideUi={!showUi}
          initialState="hand"
          licenseKey={licenseKey === "" ? undefined : licenseKey}
          locale={language}
          options={landing === undefined ? undefined : PUBLIC_EDITOR_OPTIONS}
          overrides={OVERRIDES}
          themes={boardThemes}
          tools={TOOLS}
          onMount={(mounted) => {
            orderInkSwatches();
            // WARNING: tldraw's menus read the user preference rather than the locale prop.
            mounted.user.updateUserPreferences({ locale: language });
            if (landing !== undefined) {
              const page = publicLandingPage(mounted);
              if (page !== undefined && mounted.getCurrentPageId() !== page)
                mounted.setCurrentPage(page);
              fitPublicBoardIntro(mounted);
              rememberExistingArrows(mounted);
            }
            onEditor(mounted);
            return () => onEditor(null);
          }}
          shapeUtils={landing ? LANDING_SHAPE_UTILS : SHAPE_UTILS}
          store={store}
        >
          {active && <BoardFileHandlers />}
          {active && <PrerenderHandOver />}
          {landing !== undefined && <PublicPageDeleteGuard />}
          {landing === undefined && !secret && <PageKeeper board={board} copy={copy} />}
          <ThemeKeeper />
        </Tldraw>
      </DeckContext.Provider>
    </div>
  );
}
