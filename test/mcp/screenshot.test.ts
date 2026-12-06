import { createShapeId } from "@tldraw/tlschema";
import { expect, it } from "vitest";

import { applyOps } from "../../src/mcp/board";
import { readPage } from "../../src/mcp/page-read";
import { captureClusterScreenshot } from "../../src/mcp/screenshot";
import { Doc } from "../../src/ops/doc";
import { freshBoard } from "./support";

it("sends only the requested cluster and its dependencies to the renderer", async () => {
  const { grant, room, records } = freshBoard();
  await applyOps(room, grant, {
    ops: [
      { op: "add", id: "selected", kind: "box", text: "North Gate", at: { x: 0, y: 0 } },
      { op: "add", id: "unrelated", kind: "box", text: "South Gate", at: { x: 15000, y: 0 } },
    ],
  });
  const doc = new Doc(await records());
  const [page] = doc.pages();
  const pageRead = readPage(doc, page!, []);
  const target = pageRead.clusters.find(({ label }) => label.includes("North Gate"))!;
  const result = await captureClusterScreenshot(
    doc,
    page!,
    { kind: "ordinal", ordinal: 0 },
    [target.id],
    { boardId: grant.board, size: 512, theme: "light" },
    async (_boardId, snapshot) => {
      expect(snapshot.shapeIds).toEqual([createShapeId("selected")]);
      expect(
        snapshot.records.filter((record) => record.typeName === "shape").map(({ id }) => id),
      ).toEqual([createShapeId("selected")]);
      return { data: "test-png", missingImages: 0 };
    },
  );
  expect(result.content).toContainEqual({ type: "image", mimeType: "image/png", data: "test-png" });
});
