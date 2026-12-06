/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw identifies tokens by TLShapeId. */
import type { Editor, TLShapeId } from "tldraw";

import { useEffect, useId, useEffectEvent, useRef, useState } from "react";

import { type Listing, initiativeValue, trackerKey } from "./owlbear-extension";
import { navigateTracker, navigationFields } from "./owlbear-navigation";
import { z } from "./zod";

const theme = {
  mode: "LIGHT",
  primary: { light: "#638971", main: "#304c3e", dark: "#23382e", contrastText: "#ffffff" },
  secondary: { light: "#c4b0cf", main: "#70517e", dark: "#543c60", contrastText: "#ffffff" },
  background: { default: "#fffefa", paper: "#fffefa" },
  text: { primary: "#242a24", secondary: "#545d52", disabled: "#777b74" },
};
const menu = "rodeo.owlbear.initiative-tracker/menu/toggle";
type TrackerReply = {
  ready?: boolean;
  theme?: typeof theme;
  role?: "GM" | "PLAYER";
  items?: TrackerItem[];
};
const envelope = z.object({
  id: z.string().max(96),
  ref: z.string(),
  nonce: z.string().max(90).optional(),
  data: z
    .object({
      id: z.string().optional(),
      ...navigationFields,
      height: z.number().optional(),
      updates: z
        .array(
          z.object({
            id: z.string(),
            metadata: z
              .object({
                [trackerKey]: initiativeValue.optional(),
              })
              .optional(),
          }),
        )
        .max(128)
        .optional(),
    })
    .optional(),
});
export type TrackerItem = {
  id: TLShapeId;
  type: string;
  layer: string;
  name: string;
  text: { plainText: string };
  visible: boolean;
  metadata: { [trackerKey]?: InitiativeValue };
};
export type InitiativeValue = { count: string; active: boolean };
export function TrackerPanel({
  editor,
  entry,
  items,
  selected,
  update,
  owner,
  labels,
}: {
  editor: Editor;
  entry: Listing;
  items: TrackerItem[];
  selected: TrackerItem[];
  update: (updates: { id: TLShapeId; value?: InitiativeValue }[]) => void;
  owner: boolean;
  labels: { add: string; remove: string };
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ref = useId();
  const [registered, setRegistered] = useState(false);
  const inOrder = selected.some((actor) => !!actor.metadata[trackerKey]);
  const [height, setHeight] = useState(129);
  const target = new URL(entry.panel);
  target.searchParams.set("obrref", btoa(location.origin + " tabletop"));
  const receive = useEffectEvent((event: MessageEvent) => {
    const sender = frame.current?.contentWindow;
    if (!sender || event.source !== sender || event.origin !== "null") return;
    const message = envelope.safeParse(event.data).data;
    if (!message || message.ref !== ref) return;
    const scene = items;
    let result: TrackerReply | ReturnType<typeof navigateTracker> = {};
    switch (message.id) {
      case "OBR_SCENE_IS_READY":
        result = { ready: true };
        break;
      case "OBR_THEME_GET_THEME":
        result = { theme };
        break;
      case "OBR_PLAYER_GET_ROLE":
        result = { role: owner ? "GM" : "PLAYER" };
        break;
      case "OBR_CONTEXT_MENU_CREATE":
        setRegistered(message.data?.id === menu);
        break;
      case "OBR_ACTION_SET_HEIGHT":
        if (message.data?.height !== undefined)
          setHeight(Math.max(129, Math.min(400, message.data.height)));
        break;
      case "OBR_SCENE_ITEMS_GET_ALL_ITEMS":
        result = { items: scene };
        break;
      case "OBR_SCENE_ITEMS_GET_ITEMS": {
        const actors = new Map(scene.map((actor) => [String(actor.id), actor]));
        result = { items: (message.data?.ids ?? []).flatMap((id) => actors.get(id) ?? []) };
        break;
      }
      case "OBR_SCENE_ITEMS_UPDATE_ITEMS": {
        if (!Array.isArray(message.data?.updates)) return;
        const actors = new Map(scene.map((actor) => [String(actor.id), actor]));
        const changed = message.data.updates.filter((change) => change.metadata !== undefined);
        const updates = changed.flatMap((change) => {
          const actor = actors.get(change.id);
          if (!actor || !change.metadata) return [];
          const value = change.metadata[trackerKey];
          if (!owner && (!actor.metadata[trackerKey] || !value)) return [];
          return [{ id: actor.id, value }];
        });
        if (updates.length !== changed.length) {
          if (message.nonce)
            sender.postMessage(
              { id: message.id + "_ERROR" + message.nonce, data: "Invalid initiative update" },
              "*",
            );
          return;
        }
        update(updates);
        break;
      }
      default:
        result = navigateTracker(editor, message.id, message.data ?? {}, scene);
        if (result !== null) break;
        if (message.nonce)
          sender.postMessage(
            { id: message.id + "_ERROR" + message.nonce, data: "Unsupported tracker operation" },
            "*",
          );
        return;
    }
    if (message.nonce)
      sender.postMessage({ id: message.id + "_RESPONSE" + message.nonce, data: result }, "*");
  });
  useEffect(() => {
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { id: "OBR_SCENE_ITEMS_EVENT_CHANGE", data: { items } },
      "*",
    );
  }, [items]);
  return (
    <>
      <iframe
        title={entry.name}
        ref={frame}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src={target.href}
        style={{ height, maxWidth: "100%", width: Math.max(250, Math.min(340, entry.width)) }}
        onLoad={() =>
          frame.current?.contentWindow?.postMessage(
            { id: "OBR_READY", data: { ref, userId: ref } },
            "*",
          )
        }
      />
      <button
        type="button"
        data-gizmo-market-action
        hidden={!owner}
        disabled={!registered || selected.length === 0}
        onClick={() =>
          frame.current?.contentWindow?.postMessage(
            {
              id: "OBR_CONTEXT_MENU_EVENT_CLICK",
              data: { id: menu, elementId: "party", context: { items: selected } },
            },
            "*",
          )
        }
      >
        {inOrder ? labels.remove : labels.add}
      </button>
    </>
  );
}
