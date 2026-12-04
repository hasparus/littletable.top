import { type ClientSettings, DEFAULT_SETTINGS } from "./settings";

/** The build's settings, from the environment the build runs in. */
export function settingsFromEnv() {
  const licenseKey = process.env["TLDRAW_LICENSE_KEY"] ?? "";
  const standalone: ClientSettings = { ...DEFAULT_SETTINGS, licenseKey };
  if (process.env["TABLETOP_MODE"] === "standalone") return standalone;
  const hostOrigin = process.env["TABLETOP_HOST_ORIGIN"] ?? "http://localhost:8000";
  const hosted: ClientSettings = {
    ...DEFAULT_SETTINGS,
    hosted: { bootstrapUrl: `${hostOrigin}/b/{code}/bootstrap/`, exitUrl: `${hostOrigin}/` },
    licenseKey,
    mode: "hosted",
  };
  return hosted;
}
