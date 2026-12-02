import type { Properties } from "posthog-js";

const SHARE_PATH = /\/(b|p|rooms)\/[a-z\d_-]+(?:\/[a-f\d-]{36})?/giu;
const INLINE_URL = /https?:\/\/[^\s"'<>]+/giu;

function redactPath(value: string) {
  return value.replaceAll(SHARE_PATH, "/$1/_");
}

export function replayUrl(value: string) {
  return redactPath(value.split(/[?#]/u, 1)[0] ?? "");
}

export function maskAttribute(name: string, value: string, element?: Element) {
  if (name === "href" && element?.localName === "link") return replayUrl(value);
  if (name === "style" && !/url\s*\(/iu.test(value)) return value;
  if (name === "class" || name === "role" || name === "type" || name === "tabindex") return value;
  return "";
}

export function redactProperties(properties: Properties, privatePage: boolean) {
  // WARNING: SAFETY: The input is the SDK event properties object and the replacer preserves its object structure.
  return JSON.parse(
    JSON.stringify(properties, (key, value) => {
      if (privatePage && (key === "title" || key === "$title")) return;
      // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Only serialized strings can contain URLs.
      if (typeof value !== "string") return value;
      if (value.startsWith("/") || value.startsWith("http://") || value.startsWith("https://")) {
        return replayUrl(value);
      }
      return redactPath(value.replaceAll(INLINE_URL, replayUrl));
    }),
  ) as Properties;
}
