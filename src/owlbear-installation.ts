import { getHashForString } from "@tldraw/utils";
import { T } from "@tldraw/validate";

import { trackerPresentations } from "./owlbear-practice-source";

export function extensionUrl(source: string, app: string) {
  const url = URL.canParse(source) ? new URL(source) : null;
  if (
    !url ||
    url.protocol !== "https:" ||
    url.origin === app ||
    url.username ||
    url.password ||
    !/^https:\/\/[a-z\d.-]+(?::\d+)?$/u.test(url.origin) ||
    url.href.length > 2048
  )
    return null;
  return url;
}

export function manifestUrl(source: string, app: string) {
  const url = extensionUrl(source, app);
  return url?.pathname.endsWith("/manifest.json") && !url.hash ? url.href : null;
}

export const defaultAccess = {
  scene: false,
  edit: false,
  delete: false,
  upload: false,
  history: false,
  grid: false,
  fog: false,
  background: false,
};
const source = T.string;
const extension = T.object({
  source,
  name: T.string,
  panel: T.string.optional(),
  background: T.string.optional(),
  width: T.number,
  height: T.number,
  access: T.object({
    scene: T.boolean,
    edit: T.boolean,
    delete: T.boolean,
    grid: T.boolean,
    fog: T.boolean,
    upload: T.boolean,
    history: T.boolean,
    background: T.boolean,
  }),
});
export type Extension = T.TypeOf<typeof extension>;
export const extensionChange = T.union("kind", {
  install: T.object({ kind: T.literal("install"), extension }),
  enableMaps: T.object({ kind: T.literal("enableMaps"), source, id: T.string }),
  approve: T.object({ kind: T.literal("approve"), source }),
  remove: T.object({ kind: T.literal("remove"), source }),
  present: T.object({
    kind: T.literal("present"),
    source,
    presentation: T.literalEnum(...trackerPresentations),
  }),
});
export type ExtensionCommand = T.TypeOf<typeof extensionChange> | { kind: "read" };
export const installation = T.object({
  ...extension.config,
  approved: T.boolean,
  presentation: T.literalEnum(...trackerPresentations),
  id: T.string,
});
export type Installation = T.TypeOf<typeof installation>;

export function validExtension(entry: Extension, app: string, review = false) {
  const url = manifestUrl(entry.source, app);
  return (
    url === entry.source &&
    entry.name.trim().length > 0 &&
    entry.name.length <= 100 &&
    (!!entry.panel || (!!entry.background && (review || entry.access.background))) &&
    (!entry.access.background || !!entry.background) &&
    (entry.access.scene || (!entry.access.edit && !entry.access.delete)) &&
    [entry.panel, entry.background].every(
      (page) =>
        page === undefined || extensionUrl(page, app)?.origin === new URL(entry.source).origin,
    )
  );
}

export const sdkRequest = T.union("kind", {
  snapshot: T.object({ kind: T.literal("snapshot"), id: T.string }),
  metadata: T.object({
    kind: T.literal("metadata"),
    id: T.string,
    scope: T.literalEnum("player", "room", "scene"),
    page: T.string,
    update: T.jsonDict(),
    remove: T.arrayOf(T.string),
  }),
  broadcast: T.object({
    kind: T.literal("broadcast"),
    id: T.string,
    channel: T.string,
    data: T.jsonValue,
    destination: T.literalEnum("ALL", "REMOTE"),
  }),
});
export type SdkRequest = T.TypeOf<typeof sdkRequest>;
export const sdkState = T.dict(T.string, T.jsonDict());
export type SdkState = T.TypeOf<typeof sdkState>;
export const sdkEvent = T.object({ owlbear: T.string, sender: T.string, message: sdkRequest });
export type SdkEvent = T.TypeOf<typeof sdkEvent>;

export function applyMetadata(
  state: SdkState,
  request: Extract<SdkRequest, { kind: "metadata" }>,
  sender: string,
) {
  const key =
    request.scope === "player"
      ? "player:" + sender
      : request.scope === "scene"
        ? "scene:" + request.page
        : "room";
  const removed = new Set(request.remove);
  const record = Object.fromEntries(
    Object.entries({ ...state[key], ...request.update }).filter(([name]) => !removed.has(name)),
  );
  return { ...state, [key]: record };
}

export function extensionPlayer(id: string, user: string) {
  return "player-" + getHashForString(id + "-" + user);
}
