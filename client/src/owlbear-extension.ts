import type { PassKeeper } from "./bootstrap";

import {
  trackerOrigins,
  trackerPresentations,
  type TrackerPresentation,
} from "../../src/owlbear-practice-source";
import { z } from "./zod";
export const trackerKey = "rodeo.owlbear.initiative-tracker/metadata";
export const initiativeValue = z.object({ count: z.string().max(60), active: z.boolean() });
export type Listing = { name: string; origin: string; panel: string; width: number };
const listingManifest = z.object({
  manifest_version: z.literal(1),
  name: z.string().min(1).max(100),
  action: z.object({ popover: z.string(), width: z.number().optional() }),
});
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

const installation = z.object({
  installed: z.boolean(),
  publisher: z.url(),
  presentation: z.enum(trackerPresentations),
});

export type TrackerInstallation = z.infer<typeof installation>;
export async function trackerState(
  keeper: PassKeeper,
  method: "GET" | "PUT" | "DELETE" | "PATCH",
  signal: AbortSignal,
  publisher?: string,
  presentation?: TrackerPresentation,
) {
  const res = await fetch(keeper.room + "/owlbear", {
    method,
    headers: {
      Authorization: "Bearer " + (await keeper.pass()),
      ...(presentation && { "X-Tracker-Presentation": presentation }),
      ...(publisher && { "X-Tracker-Publisher": publisher }),
    },
    signal,
  });
  if (!res.ok) throw new Error("Tracker unavailable");
  return installation.parse(await res.json());
}
