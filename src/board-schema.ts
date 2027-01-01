import {
  createShapePropsMigrationIds,
  createShapePropsMigrationSequence,
  createTLSchema,
  DefaultColorStyle,
  DefaultFontStyle,
  defaultShapeSchemas,
  EnumStyleProp,
  geoShapeProps,
  type TLDefaultColor,
  richTextValidator,
} from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

/** A document's text, as stored, may take up to this many bytes of JSON. */
export const MAX_DOC_BYTES = 200_000;

export const DOC_TYPE = "doc" as const;

/** A long rich-text document on the board: a card of fixed size that scrolls while edited. */
export const docProps = {
  color: DefaultColorStyle,
  font: DefaultFontStyle,
  h: T.nonZeroNumber,
  richText: richTextValidator.check((text) => {
    if (JSON.stringify(text).length > MAX_DOC_BYTES) throw new Error("Document is too long");
  }),
  w: T.nonZeroNumber,
};

const versions = createShapePropsMigrationIds(DOC_TYPE, {
  AddColor: 2,
  AddFont: 1,
  PlainIsNeutral: 3,
});

export const docMigrations = createShapePropsMigrationSequence({
  sequence: [
    {
      id: versions.AddFont,
      up: (props) => {
        props.font = "sans";
      },
      down: (props) => {
        delete props.font;
      },
    },
    {
      id: versions.AddColor,
      up: (props) => {
        props.color = "white";
      },
      down: (props) => {
        delete props.color;
      },
    },
    {
      id: versions.PlainIsNeutral,
      up: (props) => {
        if (props.color === "white") props.color = "black";
      },
      down: (props) => {
        if (props.color === "black") props.color = "white";
      },
    },
  ],
});

export type DocProps = { [K in keyof typeof docProps]: T.TypeOf<(typeof docProps)[K]> };

declare module "@tldraw/tlschema" {
  interface TLThemeDefaultColors {
    "ink-black": TLDefaultColor;
    "ink-white": TLDefaultColor;
  }

  interface TLGlobalShapePropsMap {
    doc: DocProps;
  }
}

for (const style of [DefaultColorStyle, geoShapeProps.labelColor]) {
  if (style instanceof EnumStyleProp) style.addValues("ink-black", "ink-white");
}

/** The board's record schema: tldraw's own, plus documents. Every reader and writer uses it. */
export const boardSchema = createTLSchema({
  shapes: { ...defaultShapeSchemas, [DOC_TYPE]: { migrations: docMigrations, props: docProps } },
});
