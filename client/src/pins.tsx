import { EditorContent, useEditor as useRichTextEditor } from "@tiptap/react";
import { richTextValidator } from "@tldraw/tlschema";
import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import {
  DefaultFontStyle,
  type Editor,
  embedShapePermissionDefaults,
  getEmbedInfo,
  getFontFamily,
  isShapeId,
  tipTapDefaultExtensions,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  useEditor,
  useValue,
} from "tldraw";

import { DOC_TYPE } from "../../src/board-schema";
import { PINNABLE } from "../../src/pin";
import { richTextWords } from "../../src/search-text";
import { fill } from "./copy";
import { EMBEDS } from "./embeds";
import { Icon } from "./icons";
import { usePhone } from "./phone";
import { type Pin, pin, pinsOf, placePin, unpin } from "./pin-store";
import { useBoardUi } from "./ui";

const TITLE_LENGTH = 40;

const drawingOf = (editor: Editor, id: string) => (isShapeId(id) ? editor.getShape(id) : undefined);

/** "Pin to screen" or "Unpin", and for owners and managers "Show to everyone". */
export function PinMenuItems() {
  const editor = useEditor();
  const { board, copy, showToEveryone } = useBoardUi();
  const pins = pinsOf(board);
  const only = useValue(
    "one pinnable drawing",
    () => {
      const [drawn, ...more] = editor.getSelectedShapes();
      return drawn !== undefined && more.length === 0 && PINNABLE.includes(drawn.type)
        ? drawn.id
        : null;
    },
    [editor],
  );
  const pinned = useValue("pinned", () => pins.get().some(({ id }) => id === only), [pins, only]);
  if (only === null) return null;
  return (
    <TldrawUiMenuGroup id="board-pins">
      <TldrawUiMenuItem
        id="board-pin"
        label={pinned ? copy.unpin : copy.pinToScreen}
        onSelect={() => (pinned ? unpin(board, only) : pin(board, only))}
      />
      {showToEveryone !== undefined && (
        <TldrawUiMenuItem
          id="board-pin-everyone"
          label={copy.showToEveryone}
          onSelect={() => {
            pin(board, only);
            void showToEveryone(only);
          }}
        />
      )}
    </TldrawUiMenuGroup>
  );
}

function titleOf(editor: Editor, id: string, fallback: string) {
  const drawn = drawingOf(editor, id);
  if (drawn?.type === DOC_TYPE) {
    const { content } = drawn.props.richText;
    const first = richTextWords({ content: content.slice(0, 1), type: "doc" }).trim();
    return first === "" ? fallback : first.slice(0, TITLE_LENGTH);
  }
  if (drawn?.type === "embed") {
    return getEmbedInfo(EMBEDS, drawn.props.url)?.definition.title ?? drawn.props.url;
  }
  return fallback;
}

function DocPin({ editor, id }: { editor: Editor; id: string }) {
  const { copy } = useBoardUi();
  const doc = useValue(
    "pinned document",
    () => {
      const drawn = drawingOf(editor, id);
      return drawn?.type === DOC_TYPE ? drawn.props : null;
    },
    [editor, id],
  );
  const text = doc?.richText ?? null;
  const fontFamily = useValue(
    "pinned document font",
    () => getFontFamily(editor.getCurrentTheme(), doc?.font ?? "sans"),
    [editor, doc?.font],
  );
  const writing = useRichTextEditor({
    coreExtensionOptions: { clipboardTextSerializer: { blockSeparator: "\n" } },
    editorProps: { attributes: { class: "tl-rich-text min-h-full p-4 outline-none" } },
    // WARNING: tldraw's extensions bring their own text direction; TipTap's core one would duplicate it.
    enableCoreExtensions: { textDirection: false },
    extensions: editor.getTextOptions().tipTapConfig?.extensions ?? tipTapDefaultExtensions,
    immediatelyRender: true,
    textDirection: "auto",
    onUpdate: ({ editor: written }) => {
      if (!isShapeId(id)) return;
      const richText = richTextValidator.validate(written.getJSON());
      editor.run(() => editor.updateShape({ id, props: { richText }, type: DOC_TYPE }), {
        history: "ignore",
      });
    },
  });
  useEffect(() => {
    if (text === null || writing.isFocused) return;
    if (JSON.stringify(writing.getJSON()) === JSON.stringify(text)) return;
    writing.commands.setContent(writing.schema.nodeFromJSON(text), { emitUpdate: false });
  }, [text, writing]);
  return (
    <>
      <label className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2 text-sm">
        <span>{copy.font}</span>
        <select
          className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-bg-secondary px-3 text-foreground focus-visible:outline-2 focus-visible:outline-border-focus"
          onChange={(event) => {
            if (!isShapeId(id)) return;
            const font = DefaultFontStyle.validate(event.currentTarget.value);
            editor.markHistoryStoppingPoint("change document font");
            editor.updateShape({ id, props: { font }, type: DOC_TYPE });
          }}
          value={doc?.font ?? "sans"}
        >
          <option value="draw">{copy.fontDraw}</option>
          <option value="sans">{copy.fontSans}</option>
          <option value="serif">{copy.fontSerif}</option>
          <option value="mono">{copy.fontMono}</option>
        </select>
      </label>
      <EditorContent
        className="min-h-0 flex-1 overflow-y-auto"
        editor={writing}
        style={{ fontFamily, fontSize: 16, lineHeight: 1.4 }}
      />
    </>
  );
}

function EmbedPin({ editor, id, title }: { editor: Editor; id: string; title: string }) {
  const url = useValue(
    "pinned embed",
    () => {
      const drawn = drawingOf(editor, id);
      return drawn?.type === "embed" ? drawn.props.url : null;
    },
    [editor, id],
  );
  const embed = url === null ? undefined : getEmbedInfo(EMBEDS, url);
  if (embed === undefined) return null;
  const permissions = { ...embedShapePermissionDefaults, ...embed.definition.overridePermissions };
  const sandbox = Object.entries(permissions)
    .filter(([, allowed]) => allowed)
    .map(([permission]) => permission)
    .join(" ");
  return (
    <iframe
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      className="min-h-0 w-full flex-1 border-0"
      referrerPolicy="no-referrer"
      sandbox={sandbox}
      src={embed.embedUrl}
      title={title}
    />
  );
}

function PinWindow({ editor, phone, place }: { editor: Editor; phone: boolean; place: Pin }) {
  const { board, copy } = useBoardUi();
  const heading = useId();
  const frame = useRef<HTMLElement>(null);
  const [moving, setMoving] = useState<{ dx: number; dy: number } | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const { id } = place;
  const kind = useValue("pinned kind", () => drawingOf(editor, id)?.type ?? null, [editor, id]);
  const title = useValue("pinned title", () => titleOf(editor, id, copy.docTool), [
    copy.docTool,
    editor,
    id,
  ]);

  useEffect(() => {
    const surface = frame.current;
    if (surface === null || phone) return;
    const resized = new ResizeObserver(() => {
      const { offsetHeight: h, offsetWidth: w } = surface;
      if (w !== place.w || h !== place.h) placePin(board, id, { ...place, h, w });
    });
    resized.observe(surface);
    return () => resized.disconnect();
  }, [board, id, phone, place]);

  const startMove = (event: PointerEvent<HTMLElement>) => {
    const onButton = event.target instanceof Element && event.target.closest("button") !== null;
    if (phone || event.button !== 0 || onButton) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    setMoving({ dx: 0, dy: 0 });
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (start?.pointer !== event.pointerId) return;
    setMoving({ dx: event.clientX - start.x, dy: event.clientY - start.y });
  };
  const endMove = (event: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (start?.pointer !== event.pointerId) return;
    drag.current = null;
    setMoving(null);
    const x = Math.min(Math.max(place.x + event.clientX - start.x, 0), innerWidth - 80);
    const y = Math.min(Math.max(place.y + event.clientY - start.y, 0), innerHeight - 48);
    placePin(board, id, { ...place, x, y });
  };

  if (kind === null) return null;
  const at = phone
    ? undefined
    : {
        height: place.h,
        left: place.x + (moving?.dx ?? 0),
        top: place.y + (moving?.dy ?? 0),
        width: place.w,
      };
  return (
    <section
      aria-labelledby={heading}
      className={`fixed z-40 flex flex-col overflow-hidden rounded-2xl border border-border bg-bg-secondary text-foreground shadow-toast ${phone ? "inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+8rem)] h-[40dvh]" : "min-h-40 min-w-56 resize"}`}
      data-board-pin
      ref={frame}
      style={at}
    >
      <header
        className={`flex shrink-0 items-center gap-2 border-b border-border py-1 ps-4 pe-1 ${phone ? "" : "cursor-move touch-none select-none"}`}
        onPointerCancel={endMove}
        onPointerDown={startMove}
        onPointerMove={move}
        onPointerUp={endMove}
      >
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" dir="auto" id={heading}>
          {title}
        </h2>
        <button
          aria-label={fill(copy.unpinNamed, { title })}
          className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-border-focus"
          onClick={() => unpin(board, id)}
          title={copy.unpin}
          type="button"
        >
          <Icon className="size-4" name="Close" />
        </button>
      </header>
      {kind === DOC_TYPE ? (
        <DocPin editor={editor} id={id} />
      ) : (
        <EmbedPin editor={editor} id={id} title={title} />
      )}
    </section>
  );
}

/**
 * The drawings this person pinned to their screen, each in a window they can
 * move and resize. A phone shows the latest one above the toolbar.
 */
export function PinnedLayer({ editor }: { editor: Editor }) {
  const { board } = useBoardUi();
  const phone = usePhone();
  const pins = pinsOf(board);
  const here = useValue(
    "pins on this layer",
    () => pins.get().filter(({ id }) => drawingOf(editor, id) !== undefined),
    [editor, pins],
  );
  return (
    <>
      {(phone ? here.slice(-1) : here).map((place) => (
        <PinWindow editor={editor} key={place.id} phone={phone} place={place} />
      ))}
    </>
  );
}
