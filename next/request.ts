import { headers } from "next/headers";
import { cache } from "react";

import type { Language } from "../client/settings";

import { settings } from "./settings";

const forwarded = cache(async (name: string) => {
  const sent = await headers();
  return sent.get(name);
});

/** The language the request asks for, as the Worker forwards it. */
export const requestLocale = cache(async () => {
  const asked = await forwarded("x-tabletop-locale");
  const locale: Language = asked === "pl" || asked === "en" ? asked : settings.language;
  return locale;
});

export const requestNonce = cache(async () => (await forwarded("x-nonce")) ?? undefined);

export const requestUrl = cache(async () => new URL((await forwarded("x-tabletop-url"))!));
