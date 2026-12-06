/* oxlint-disable anti-slop/no-shape-in-symbol-names -- tldraw identifies tokens by TLShapeId. */
import type { TLShapeId } from "tldraw";

import { useEffect, useId, useEffectEvent, useRef, useState } from "react";
import { z } from "zod";

import { trackerOrigins } from "../../src/owlbear-practice-source";

const theme = {
  mode: "LIGHT",
  primary: { light: "#638971", main: "#304c3e", dark: "#23382e", contrastText: "#ffffff" },
  secondary: { light: "#c4b0cf", main: "#70517e", dark: "#543c60", contrastText: "#ffffff" },
  background: { default: "#fffefa", paper: "#fffefa" },
  text: { primary: "#242a24", secondary: "#545d52", disabled: "#777b74" },
};
export const trackerKey = "rodeo.owlbear.initiative-tracker/metadata";
export const initiativeValue = z.object({ count: z.string().max(60), active: z.boolean() });
const menu = "rodeo.owlbear.initiative-tracker/menu/toggle";
export type Listing = { name: string; origin: string; panel: string; width: number };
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
      ids: z.array(z.string()).max(128).optional(),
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
const listingManifest = z.object({
  manifest_version: z.literal(1),
  name: z.string().min(1).max(100),
  action: z.object({ popover: z.string(), width: z.number().optional() }),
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
  entry,
  items,
  selected,
  update,
  owner,
  labels,
}: {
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
    let result: TrackerReply = {};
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

export async function readListing(
  source: string,
  origins = trackerOrigins(new URL(location.href)),
) {
  const url = new URL(source);
  if (
    !origins.includes(url.origin) ||
    url.origin === location.origin ||
    url.href !== url.origin + "/manifest.json"
  )
    throw new Error("Use the Initiative Tracker manifest URL.");
  const res = await fetch(url, {
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("The publisher did not serve the manifest.");
  const manifest = listingManifest.safeParse(await res.json()).data;
  if (!manifest) throw new Error("Expected an Owlbear v1 popover.");
  const panel = new URL(manifest.action.popover, url);
  if (
    panel.origin !== url.origin ||
    panel.protocol !== url.protocol ||
    panel.username ||
    panel.password
  )
    throw new Error("The panel must come from the manifest publisher.");
  return {
    name: manifest.name,
    origin: url.origin,
    panel: panel.href,
    width: Number(manifest.action.width) || 250,
  };
}
