import type { getAssetUrlsByImport } from "@tldraw/assets/imports.vite";

import { useEffect, useId, useRef, useState } from "react";
import { type Editor, Tldraw } from "tldraw";
import { z } from "zod";

import { trackerOrigin, trackerOrigins } from "../../src/owlbear-practice-source";
import { practiceActors, practiceInitiative, startPracticeEncounter } from "./gizmo-playground";
import "./owlbear-practice.css";

const theme = {
  mode: "LIGHT",
  primary: { light: "#638971", main: "#304c3e", dark: "#23382e", contrastText: "#ffffff" },
  secondary: { light: "#c4b0cf", main: "#70517e", dark: "#543c60", contrastText: "#ffffff" },
  background: { default: "#fffefa", paper: "#fffefa" },
  text: { primary: "#242a24", secondary: "#545d52", disabled: "#777b74" },
};
const key = "rodeo.owlbear.initiative-tracker/metadata";
const menu = "rodeo.owlbear.initiative-tracker/menu/toggle";
type Listing = { name: string; origin: string; panel: string; width: number };
type TrackerReply = {
  ready?: boolean;
  theme?: typeof theme;
  role?: "GM";
  items?: ReturnType<typeof practiceActors>;
};
const envelope = z.object({
  id: z.string().max(96),
  ref: z.string(),
  nonce: z.string().max(90).optional(),
  data: z
    .object({
      id: z.string().optional(),
      ids: z.array(z.string()).max(3).optional(),
      height: z.number().optional(),
      updates: z
        .array(
          z.object({
            id: z.string(),
            metadata: z
              .object({
                [key]: z.object({ count: z.string().max(60), active: z.boolean() }).optional(),
              })
              .optional(),
          }),
        )
        .max(3)
        .optional(),
    })
    .optional(),
});
const listingManifest = z.object({
  manifest_version: z.literal(1),
  name: z.string().min(1).max(100),
  action: z.object({ popover: z.string(), width: z.number().optional() }),
});
function TrackerPanel({ entry, editor }: { entry: Listing; editor: Editor }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ref = useId();
  const [registered, setRegistered] = useState(false);
  const [inOrder, setInOrder] = useState(false);
  const [height, setHeight] = useState(129);
  const target = new URL(entry.panel);
  target.searchParams.set("obrref", btoa(location.origin + " practice"));
  useEffect(() => {
    function receive(event: MessageEvent) {
      const sender = frame.current?.contentWindow;
      if (!sender || event.source !== sender || event.origin !== "null") return;
      const message = envelope.safeParse(event.data).data;
      if (!message || message.ref !== ref) return;
      const scene = practiceActors(editor);
      let result: TrackerReply = {};
      switch (message.id) {
        case "OBR_SCENE_IS_READY":
          result = { ready: true };
          break;
        case "OBR_THEME_GET_THEME":
          result = { theme };
          break;
        case "OBR_PLAYER_GET_ROLE":
          result = { role: "GM" };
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
          for (const change of message.data.updates) {
            if (change.metadata) practiceInitiative(editor, change.id, change.metadata[key]);
          }
          const current = practiceActors(editor);
          setInOrder(current.every((item) => !!item.metadata[key]));
          sender.postMessage({ id: "OBR_SCENE_ITEMS_EVENT_CHANGE", data: { items: current } }, "*");
          break;
        }
        default:
          if (message.nonce)
            sender.postMessage(
              { id: message.id + "_ERROR" + message.nonce, data: "Unsupported in practice" },
              "*",
            );
          return;
      }
      if (message.nonce)
        sender.postMessage({ id: message.id + "_RESPONSE" + message.nonce, data: result }, "*");
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [entry, editor, ref]);
  return (
    <>
      <iframe
        title={entry.name}
        ref={frame}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src={target.href}
        style={{ height, width: Math.max(250, Math.min(340, entry.width)) }}
        onLoad={() =>
          frame.current?.contentWindow?.postMessage(
            { id: "OBR_READY", data: { ref, userId: "practice-owner" } },
            "*",
          )
        }
      />
      <button
        type="button"
        disabled={!registered}
        onClick={() =>
          frame.current?.contentWindow?.postMessage(
            {
              id: "OBR_CONTEXT_MENU_EVENT_CLICK",
              data: { id: menu, elementId: "party", context: { items: practiceActors(editor) } },
            },
            "*",
          )
        }
      >
        {inOrder ? "Remove party from initiative" : "Add party to initiative"}
      </button>
    </>
  );
}

async function readListing(source: string) {
  const origins = trackerOrigins(new URL(location.href));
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
  if (panel.origin !== url.origin)
    throw new Error("The panel must come from the manifest publisher.");
  return {
    name: manifest.name,
    origin: url.origin,
    panel: panel.href,
    width: Number(manifest.action.width) || 250,
  };
}

export function OwlbearPractice({
  assets,
  license,
}: {
  assets: ReturnType<typeof getAssetUrlsByImport>;
  license: string;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [source, setSource] = useState(trackerOrigin + "/manifest.json");
  const [entry, setEntry] = useState<Listing | null>(null);
  const [installed, setInstalled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function review() {
    if (loading) return;
    setLoading(true);
    setError("");
    await readListing(source)
      .then(setEntry)
      .catch((error_) =>
        setError(error_ instanceof Error ? error_.message : "Could not read manifest."),
      )
      .finally(() => setLoading(false));
  }
  return (
    <main data-obr-practice="" data-gizmo-practice="">
      <div data-practice-canvas="">
        <Tldraw
          hideUi
          assetUrls={assets}
          licenseKey={license || undefined}
          onMount={(mounted) => {
            startPracticeEncounter(mounted);
            setEditor(mounted);
          }}
        />
      </div>
      <aside>
        <header>
          <img src="/icon-192.png" alt="" />
          <div>
            Little Table<small>Practice table</small>
          </div>
        </header>
        <h1>{entry?.name ?? "Install an Owlbear extension"}</h1>
        {error && <p role="alert">{error}</p>}
        {entry === null ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void review();
            }}
          >
            <label htmlFor="obr-url">Owlbear manifest URL</label>
            <input
              id="obr-url"
              type="url"
              required
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
            <button type="submit" disabled={loading}>
              {loading ? "Reading manifest…" : "Review extension"}
            </button>
          </form>
        ) : installed && editor ? (
          <TrackerPanel entry={entry} editor={editor} />
        ) : (
          <>
            <p>
              Runs code from <strong>{new URL(entry.origin).host}</strong> in this practice session.
              The publisher can update that code automatically.
            </p>
            <button type="button" onClick={() => setInstalled(true)}>
              Install and open
            </button>
            <button type="button" onClick={() => setEntry(null)}>
              Back
            </button>
          </>
        )}
      </aside>
    </main>
  );
}
