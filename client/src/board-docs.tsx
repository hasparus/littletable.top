import {
  BaseBoxShapeTool,
  BaseBoxShapeUtil,
  Box,
  type Editor,
  getColorValue,
  getFontFamily,
  getFontsFromRichText,
  HTMLContainer,
  RichTextLabel,
  RichTextSVG,
  type SvgExportContext,
  type TLShape,
  type TLUiOverrides,
  toRichText,
  useEditor,
  useIsEditing,
  useValue,
} from "tldraw";

import { DOC_TYPE, docMigrations, docProps } from "../../src/board-schema";
import { richTextWords } from "../../src/search-text";
import { COPY } from "./copy";

type Doc = TLShape<typeof DOC_TYPE>;

const PADDING = 20;

const FONT = { fontSize: 16, lineHeight: 1.4 };

type Mix = { board: number; opacity: number; pencil: number };

const COLORED: Mix = { board: 0.6, opacity: 0.8, pencil: 0.5 };
const SOLID: Mix = { board: 0, opacity: 1, pencil: 1 };
const FIXED_PAINTS: Partial<
  Record<Doc["props"]["color"], { mix: Mix; pencil?: string; text?: string }>
> = {
  black: { mix: { board: 0.3, opacity: 0.8, pencil: 0 } },
  "ink-black": { mix: SOLID, pencil: "#2c2c2c", text: "#f2f2f2" },
  "ink-white": { mix: SOLID, pencil: "#f2f1ee", text: "#2c2c2c" },
};

function docPaint(editor: Editor, color: Doc["props"]["color"], mode: "dark" | "light") {
  const colors = editor.getCurrentTheme().colors[mode];
  return {
    board: colors.background,
    mix: COLORED,
    pencil: getColorValue(colors, color, "solid"),
    text: getColorValue(colors, color, "noteText"),
    ...FIXED_PAINTS[color],
  };
}

const mixed = (color: string, share: number, into: string) =>
  `color-mix(in srgb, ${color} ${share * 100}%, ${into})`;

/** A document's pencil colour as translucent glass, and the text colour that reads on it. */
export function docGlass(editor: Editor, color: Doc["props"]["color"]) {
  const { board, mix, pencil, text } = docPaint(editor, color, editor.getColorMode());
  const card = mixed(pencil, mix.pencil, "var(--color-bg-secondary)");
  return {
    backgroundColor: mixed(mixed(board, mix.board, card), mix.opacity, "transparent"),
    color: text,
  };
}

function DocCard({ doc }: { doc: Doc }) {
  const editor = useEditor();
  const language = useValue("language", () => editor.user.getLocale(), [editor]);
  const fontFamily = useValue(
    "document font",
    () => getFontFamily(editor.getCurrentTheme(), doc.props.font),
    [editor, doc.props.font],
  );
  const glass = useValue("document glass", () => docGlass(editor, doc.props.color), [
    editor,
    doc.props.color,
  ]);
  const editing = useIsEditing(doc.id);
  const empty = richTextWords(doc.props.richText).trim() === "";
  // WARNING: Chromium crops a backdrop wrongly inside a scaled-down ancestor, so the glass undoes the board's zoom.
  return (
    <HTMLContainer
      className="overflow-hidden rounded-lg border border-(--tl-color-divider) shadow-sm"
      style={{ color: glass.color, height: doc.props.h, width: doc.props.w }}
    >
      <div
        className="absolute h-[calc(100%*var(--tl-zoom))] w-[calc(100%*var(--tl-zoom))] origin-top-left scale-(--tl-scale) backdrop-blur-[calc(20px*var(--tl-zoom))]"
        style={{ backgroundColor: glass.backgroundColor }}
      />
      <div
        className="relative size-full overflow-y-auto overscroll-contain"
        data-board-doc
        style={{ pointerEvents: editing ? "all" : "none" }}
      >
        <RichTextLabel
          {...FONT}
          fontFamily={fontFamily}
          isSelected={editing}
          labelColor={glass.color}
          padding={PADDING}
          richText={doc.props.richText}
          shapeId={doc.id}
          textAlign="start"
          type={DOC_TYPE}
          verticalAlign="start"
          wrap
        />
        {empty && !editing && (
          <p className="p-5 opacity-70">{(language === "pl" ? COPY.pl : COPY.en).docEmpty}</p>
        )}
      </div>
    </HTMLContainer>
  );
}

/** A long rich-text document: a fixed card that scrolls while someone writes in it. */
export class DocUtil extends BaseBoxShapeUtil<Doc> {
  static override type = DOC_TYPE;
  static override props = docProps;
  static override migrations = docMigrations;

  override getDefaultProps() {
    return {
      color: "black",
      font: "sans",
      h: 420,
      richText: toRichText(""),
      w: 320,
    } satisfies Doc["props"];
  }

  override getFontFaces(doc: Doc) {
    return getFontsFromRichText(this.editor, doc.props.richText, {
      family: `tldraw_${doc.props.font}`,
      style: "normal",
      weight: "normal",
    });
  }

  override canEdit() {
    return true;
  }

  override canScroll() {
    return true;
  }

  override component(doc: Doc) {
    return <DocCard doc={doc} />;
  }

  override toSvg(doc: Doc, { colorMode }: SvgExportContext) {
    const colors = this.editor.getCurrentTheme().colors[colorMode];
    const { color, font, h, richText, w } = doc.props;
    const paint = docPaint(this.editor, color, colorMode);
    // WARNING: An exported SVG cannot blur what lies behind, so a document there is opaque and its text stays legible.
    return (
      <g>
        <rect fill={paint.board} height={h} rx={8} width={w} />
        <rect
          fill={paint.pencil}
          fillOpacity={paint.mix.pencil * (1 - paint.mix.board) * paint.mix.opacity}
          height={h}
          rx={8}
          stroke={colors.text}
          strokeOpacity={0.15}
          width={w}
        />
        <RichTextSVG
          {...FONT}
          bounds={new Box(0, 0, w, h)}
          fontFamily={getFontFamily(this.editor.getCurrentTheme(), font)}
          labelColor={paint.text}
          padding={PADDING}
          richText={richText}
          textAlign="start"
          verticalAlign="start"
          wrap
        />
      </g>
    );
  }

  override getIndicatorPath(doc: Doc) {
    const path = new Path2D();
    path.roundRect(0, 0, doc.props.w, doc.props.h, 8);
    return path;
  }
}

/** Draws a document where the person clicks or drags; Enter or typing starts writing. */
export class DocTool extends BaseBoxShapeTool {
  static override id = DOC_TYPE;
  override shapeType = DOC_TYPE;
}

/** Puts the document tool in the toolbar, named in each of the board's languages. */
export const docOverrides: TLUiOverrides = {
  tools(editor: Editor, tools) {
    tools[DOC_TYPE] = {
      icon: "manual",
      id: DOC_TYPE,
      label: "tool.doc",
      onSelect: () => editor.setCurrentTool(DOC_TYPE),
    };
    return tools;
  },
  translations: {
    en: { "tool.doc": COPY.en.docTool },
    pl: { "tool.doc": COPY.pl.docTool },
  },
};
