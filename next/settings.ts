import type { ClientSettings } from "../client/settings";

declare const __TABLETOP_SETTINGS__: string;

// WARNING: SAFETY: Next defines only strings, so next.config.ts sends the build's ClientSettings as JSON.
const sent = JSON.parse(__TABLETOP_SETTINGS__) as ClientSettings;

export const settings = sent;
