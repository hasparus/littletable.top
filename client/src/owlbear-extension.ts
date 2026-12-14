import { T } from "@tldraw/validate";

import type { PassKeeper } from "./bootstrap";

import {
  type Extension,
  defaultAccess,
  type ExtensionCommand,
  installation,
  validExtension,
  manifestUrl,
} from "../../src/owlbear-installation";
import { trackerOrigins } from "../../src/owlbear-practice-source";
import marketplace from "./owlbear-marketplace.json";
import { z } from "./zod";

export const sdkPayload = z.looseObject({});
export type SdkPayload = z.infer<typeof sdkPayload>;
export const trackerKey = "rodeo.owlbear.initiative-tracker/metadata";
export const initiativeValue = z.object({ count: z.string().max(60), active: z.boolean() });
export type Listing = { name: string; origin: string; panel: string; width: number };
export type InstallExtension = (entry: Extension) => Promise<void>;
const listingManifest = z.object({
  manifest_version: z.literal(1),
  name: z.string().trim().min(1).max(100),
  action: z
    .object({
      popover: z.string().min(1),
      width: z.number().optional(),
      height: z.number().optional(),
    })
    .optional(),
  background_url: z.string().min(1).optional(),
});

// WARNING: Only exact reviewed marketplace URLs may use publisher-origin frames.
const catalog = new Map(Object.entries(marketplace));
export function relayUrl(url: string) {
  return "/owlbear-frame?origin=" + encodeURIComponent(new URL(url).origin);
}
export function connectRelay(frame: HTMLIFrameElement, url: string, source?: string) {
  const channel = new MessageChannel();
  const publisher =
    source !== undefined && catalog.has(source) && new URL(source).origin === new URL(url).origin;
  frame.contentWindow?.postMessage(
    { url, manifest: source === undefined, publisher },
    location.origin,
    [channel.port2],
  );
  return channel.port1;
}
async function readManifest(source: string) {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.referrerPolicy = "no-referrer";
  frame.src = relayUrl(source);
  let port: MessagePort | undefined;
  const signal = AbortSignal.timeout(10_000);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      frame.addEventListener(
        "load",
        () => {
          port = connectRelay(frame, source);
          port.addEventListener("message", (event) => resolve(event.data), { once: true });
          port.start();
        },
        { once: true },
      );
      document.body.append(frame);
    });
  } finally {
    port?.close();
    frame.remove();
  }
}

export async function reviewExtension(source: string) {
  if (manifestUrl(source, location.origin) !== source) throw new Error("Invalid manifest URL");
  const manifest = listingManifest.parse(catalog.get(source) ?? (await readManifest(source)));
  const entry: Extension = {
    source,
    name: manifest.name,
    panel: manifest.action && new URL(manifest.action.popover, source).href,
    width: manifest.action?.width ?? 300,
    height: manifest.action?.height ?? 320,
    background: manifest.background_url && new URL(manifest.background_url, source).href,
    access: defaultAccess,
  };
  if (!validExtension(entry, location.origin, true)) throw new Error("Invalid extension");
  return entry;
}

export async function readListing(source: string) {
  const url = new URL(source);
  if (
    !trackerOrigins(new URL(location.href)).includes(url.origin) ||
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
  if (!manifest?.action) throw new Error("Expected an Owlbear v1 popover.");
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
    width: manifest.action.width || 250,
  };
}

export async function extensionState(
  keeper: PassKeeper,
  command: ExtensionCommand,
  signal = AbortSignal.timeout(10_000),
) {
  const res = await keeper.request("/owlbear", {
    method: command.kind === "read" ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: command.kind === "read" ? undefined : JSON.stringify(command),
    signal,
  });
  if (!res.ok) throw new Error("Extensions unavailable");
  return T.arrayOf(installation).validate(await res.json());
}
