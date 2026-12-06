import { T } from "@tldraw/validate";

import { gizmoSource, normalizeManifest } from "../gizmo-packages";

const pinned = T.string.check((url) => {
  if (!gizmoSource(url))
    throw new Error("Supply a public GitHub gizmo.json permalink at a 40-character commit SHA.");
});

export const proposal = T.object({ boardId: T.string, url: pinned });
const draft = T.object({ manifest: T.string });

export function validateDraft(input: Parameters<typeof draft.validate>[0]) {
  const { manifest } = draft.validate(input);
  if (new TextEncoder().encode(manifest).byteLength > 65_536)
    throw new Error("The manifest exceeds 64 KiB.");
  const assets = new Set<string>();
  const piece = normalizeManifest(JSON.parse(manifest), (path) => {
    assets.add(path);
    return path;
  });
  return { valid: true, kind: piece.kind, assetCount: assets.size };
}

export const gizmoTools = [
  {
    name: "validate_gizmo",
    title: "Validate a Gizmo manifest",
    description:
      "Check a draft gizmo.json with the production installer schema. Accepts an HTML artifact, PsychoScript button, deck, or tracker. This checks manifest fields and declared asset paths locally. Put the manifest and images in a public GitHub repository before proposing it.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["manifest"],
      properties: {
        manifest: {
          type: "string",
          maxLength: 65_536,
          description: "The full JSON text of gizmo.json (up to 64 KiB).",
        },
      },
    },
  },
  {
    name: "propose_gizmo",
    title: "Request a Gizmo for a board",
    description:
      "Submit a commit-pinned public GitHub manifest for an owner to review on a board with edit access. Repeating a proposal returns the existing decision. Only the board owner can approve installation in the marketplace.",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["boardId", "url"],
      properties: {
        boardId: { type: "string" },
        url: {
          type: "string",
          maxLength: 450,
          description:
            "A github.com/owner/repo/blob/<40-character commit>/.../gizmo.json permalink.",
        },
      },
    },
  },
];
