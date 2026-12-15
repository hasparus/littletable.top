import { useEffect, useState } from "react";
import { type Editor, useValue } from "tldraw";

import type { PassKeeper } from "./bootstrap";
import type { SdkPayload } from "./owlbear-extension";

import {
  applyMetadata,
  extensionPlayer,
  type Installation,
  sdkEvent,
  sdkRequest,
  sdkState,
  type SdkRequest,
  type SdkEvent,
  type SdkState,
} from "../../src/owlbear-installation";
import { useLocalItems } from "./owlbear-local";
import { useWeatherPage } from "./owlbear-weather";
import { usePresent } from "./people";
import { useBoardUi } from "./ui";
import { z } from "./zod";

const metadataChange = z.object({ update: z.record(z.string(), z.json().optional()) });
const broadcast = z.object({
  channel: z.string().max(200),
  data: z.json(),
  options: z.object({ destination: z.enum(["ALL", "REMOTE", "LOCAL"]) }).optional(),
});

export function useExtensionSession(keeper: PassKeeper, editor: Editor, entry: Installation) {
  const { person, color } = useBoardUi();
  const present = usePresent(editor);
  const local = useLocalItems(editor, entry, person.owner);
  const [badgeText, setBadgeText] = useState("");
  const [badgeBackgroundColor, setBadgeBackgroundColor] = useState("#304c3e");
  const [title, setTitle] = useState<string>();
  const [size, setSize] = useState<{ width?: number; height?: number }>({});
  const page = useValue("Extension page", () => editor.getCurrentPageId(), [editor]);
  const [state, setState] = useState<SdkState | null>(null);
  const [failed, setFailed] = useState(false);
  const { id } = entry;
  const user = extensionPlayer(id, person.id);
  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    const pending: SdkEvent[] = [];
    let loaded = false;
    function receive(event: Event) {
      if (!(event instanceof CustomEvent) || !sdkEvent.isValid(event.detail)) return;
      const { message, sender } = event.detail;
      if (message.kind !== "metadata") return;
      if (loaded) setState((previous) => previous && applyMetadata(previous, message, sender));
      else pending.push(event.detail);
    }
    keeper.extensionEvents.addEventListener(id, receive, { signal });
    void keeper
      .request("/owlbear?sdk", {
        method: "POST",
        body: JSON.stringify({ kind: "snapshot", id }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      })
      .then(async (res) => sdkState.validate(await res.json()))
      .then((value) => {
        if (signal.aborted) return;
        loaded = true;
        let snapshot = value;
        for (const { message, sender } of pending)
          if (message.kind === "metadata") snapshot = applyMetadata(snapshot, message, sender);
        setState(snapshot);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [id, keeper]);

  async function send(request: SdkRequest) {
    const res = await keeper.request("/owlbear?sdk", {
      method: "POST",
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error("Extension request refused");
    return {};
  }
  const players = present
    .filter((p) => p.id !== person.id)
    .map((p) => {
      const player = extensionPlayer(id, p.id);
      return {
        id: player,
        connectionId: player,
        name: p.name,
        color: p.color,
        metadata: state?.["player:" + player] ?? {},
        role: "PLAYER",
        syncView: false,
      };
    });
  const player = {
    id: user,
    connectionId: user,
    name: person.name,
    color,
    role: person.owner ? "GM" : "PLAYER",
    metadata: state?.["player:" + user] ?? {},
    syncView: false,
  };
  const room = state?.room ?? {};
  const scene = state?.["scene:" + page] ?? {};
  const pageItem = useWeatherPage(entry, page, scene, send);
  function handle(op: string, data: SdkPayload) {
    if (op.startsWith("OBR_SCENE_LOCAL_")) return local.handle(op, data);
    switch (op) {
      case "OBR_ACTION_GET_TITLE":
        return { title: title ?? entry.name };
      case "OBR_ACTION_SET_TITLE":
        setTitle(z.string().max(100).parse(data.title));
        return {};
      case "OBR_ACTION_GET_BADGE_TEXT":
        return { badgeText };
      case "OBR_ACTION_SET_BADGE_TEXT":
        setBadgeText(z.string().max(60).optional().parse(data.badgeText) ?? "");
        return {};
      case "OBR_ACTION_GET_BADGE_BACKGROUND_COLOR":
        return { badgeBackgroundColor };
      case "OBR_ACTION_SET_BADGE_BACKGROUND_COLOR":
        setBadgeBackgroundColor(
          z
            .string()
            .regex(/^#[a-f\d]{6}$/iu)
            .parse(data.badgeBackgroundColor),
        );
        return {};
      case "OBR_PLAYER_GET_ID":
        return { id: user };
      case "OBR_PLAYER_GET_CONNECTION_ID":
        return { connectionId: user };
      case "OBR_PLAYER_GET_NAME":
        return { name: player.name };
      case "OBR_PLAYER_GET_COLOR":
        return { color };
      case "OBR_PLAYER_GET_METADATA":
        return { metadata: player.metadata };
      case "OBR_PLAYER_GET_SYNC_VIEW":
        return { syncView: false };
      case "OBR_PARTY_GET_PLAYERS":
        return { players };
      case "OBR_ROOM_GET_PERMISSIONS":
        return { permissions: [] };
      case "OBR_ROOM_GET_METADATA":
        return { metadata: room };
      case "OBR_SCENE_GET_METADATA":
        return { metadata: scene };
      case "OBR_ROOM_SET_METADATA":
      case "OBR_SCENE_SET_METADATA":
      case "OBR_PLAYER_SET_METADATA": {
        const scope =
          op === "OBR_PLAYER_SET_METADATA"
            ? "player"
            : op === "OBR_SCENE_SET_METADATA"
              ? "scene"
              : "room";
        const entries = Object.entries(metadataChange.parse(data).update);
        const remove = entries.flatMap(([key, value]) => (value === undefined ? [key] : []));
        const update = Object.fromEntries(entries.filter(([, value]) => value !== undefined));
        return send(sdkRequest.validate({ kind: "metadata", id, scope, page, update, remove }));
      }
      case "OBR_BROADCAST_SEND_MESSAGE": {
        const msg = broadcast.parse(data);
        const destination = msg.options?.destination ?? "REMOTE";
        if (destination !== "LOCAL")
          return send({ kind: "broadcast", id, channel: msg.channel, data: msg.data, destination });
        keeper.extensionEvents.dispatchEvent(
          new CustomEvent(id, {
            detail: {
              owlbear: id,
              sender: user,
              message: {
                kind: "broadcast",
                id,
                channel: msg.channel,
                data: msg.data,
                destination: "ALL",
              },
            },
          }),
        );
        return {};
      }
      default:
        return null;
    }
  }
  return {
    id,
    events: keeper.extensionEvents,
    pageItem,
    title,
    badgeText,
    badgeBackgroundColor,
    size,
    setSize,
    localItems: local.items,
    player,
    players,
    scene,
    room,
    handle,
    ready: !!state,
    failed,
  };
}
export type ExtensionSession = ReturnType<typeof useExtensionSession>;
