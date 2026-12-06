import type { TLRecord } from "@tldraw/tlschema";

import { idValidator, pageIdValidator } from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

import { artifactValue } from "./gizmo-packages";

export const gizmoAction = T.object({
  id: T.string.check((id) => {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id))
      throw new Error("Invalid action ID");
  }),
  button: idValidator<Extract<TLRecord, { type: "geo" }>["id"]>("shape"),
  page: pageIdValidator,
});
export type GizmoAction = T.TypeOf<typeof gizmoAction>;
export const artifactState = T.object({
  version: T.literal(1),
  kind: T.literal("artifact"),
  url: T.string,
  name: T.object({ en: T.string, pl: T.string }),
  preview: T.string,
  revision: T.integer,
  value: artifactValue,
});
export type ArtifactState = T.TypeOf<typeof artifactState>;
export const artifactCommit = T.object({
  piece: idValidator<Extract<TLRecord, { type: "geo" }>["id"]>("shape"),
  page: pageIdValidator,
  url: T.string,
  revision: T.integer,
  value: artifactValue,
});
export type ArtifactCommit = T.TypeOf<typeof artifactCommit>;

export const gizmoRemoval = T.object({ gizmoRemoved: T.string });

export const drawerCommit = T.object({ url: T.string, revision: T.integer, value: artifactValue });
export type DrawerCommit = T.TypeOf<typeof drawerCommit>;
