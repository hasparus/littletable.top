import {
  createShapeId,
  createTLSchema,
  defaultShapeSchemas,
  richTextValidator,
  toRichText,
} from "@tldraw/tlschema";
import { ZERO_INDEX_KEY } from "@tldraw/utils";
import { T } from "@tldraw/validate";
import { expect, it } from "vitest";

import { boardSchema } from "../src/board-schema";

it("opens documents older than fonts and colours as plain sans serif cards with the same notes and dimensions", () => {
  const oldSchema = createTLSchema({
    shapes: {
      ...defaultShapeSchemas,
      doc: { props: { h: T.nonZeroNumber, richText: richTextValidator, w: T.nonZeroNumber } },
    },
  });
  const notes = toRichText("Session notes\nZażółć gęślą jaźń");
  const legacy = boardSchema.types.shape.create({
    id: createShapeId("old-notes"),
    index: ZERO_INDEX_KEY,
    parentId: "page:page",
    props: { color: "blue", font: "sans", h: 420, richText: notes, w: 320 },
    type: "doc",
  });
  if (legacy.typeName !== "shape") throw new Error("Expected a document drawing");
  Reflect.deleteProperty(legacy.props, "font");
  Reflect.deleteProperty(legacy.props, "color");
  const migrated = boardSchema.migrateStoreSnapshot({
    schema: oldSchema.serialize(),
    store: { [legacy.id]: legacy },
  });
  expect(migrated.type).toBe("success");
  if (migrated.type !== "success") throw new Error(migrated.reason);
  expect(migrated.value[legacy.id]).toEqual({
    ...legacy,
    props: { color: "white", font: "sans", h: 420, richText: notes, w: 320 },
  });
  expect(() => boardSchema.types.shape.validate(migrated.value[legacy.id])).not.toThrow();
});
