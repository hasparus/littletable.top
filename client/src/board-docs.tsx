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

import { DOC_TYPE, docMigrations, docProps, PLAIN_DOC_COLOR } from "../../src/board-schema";
import { richTextWords } from "../../src/search-text";
import { COPY } from "./copy";

type Doc = TLShape<typeof DOC_TYPE>;

const PADDING = 20;

const FONT = { fontSize: 16, lineHeight: 1.4 };

/** The sticky-note paper and text colours a document takes, or null for a plain one. */
export function docPaper(
  editor: Editor,
  color: Doc["props"]["color"],
  mode: "dark" | "light" = editor.getColorMode(),
) {
  if (color === PLAIN_DOC_COLOR) return null;
  const colors = editor.getCurrentTheme().colors[mode];
  return {
    fill: getColorValue(colors, color, "noteFill"),
    text: getColorValue(colors, color, "noteText"),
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
  const paper = useValue("document paper", () => docPaper(editor, doc.props.color), [
    editor,
    doc.props.color,
  ]);
  const editing = useIsEditing(doc.id);
  const empty = richTextWords(doc.props.richText).trim() === "";
  return (
    <HTMLContainer
      className="overflow-hidden rounded-lg border border-(--tl-color-divider) bg-(--tl-color-panel) shadow-sm"
      style={{ backgroundColor: paper?.fill, height: doc.props.h, width: doc.props.w }}
    >
      <div
        className="relative size-full overflow-y-auto overscroll-contain"
        data-board-doc
        style={{ pointerEvents: editing ? "all" : "none" }}
      >
        <RichTextLabel
          {...FONT}
          fontFamily={fontFamily}
          isSelected={editing}
          labelColor={paper?.text ?? "var(--tl-color-text)"}
          padding={PADDING}
          richText={doc.props.richText}
          shapeId={doc.id}
          textAlign="start"
          type={DOC_TYPE}
          verticalAlign="start"
          wrap
        />
        {empty && !editing && (
          <p
            className="p-5 text-(--tl-color-text-3)"
            style={paper === null ? undefined : { color: paper.text, opacity: 0.7 }}
          >
            {(language === "pl" ? COPY.pl : COPY.en).docEmpty}
          </p>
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
    const paper = docPaper(this.editor, color, colorMode);
    return (
      <g>
        <rect
          fill={paper?.fill ?? colors.background}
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
          labelColor={paper?.text ?? colors.text}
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
