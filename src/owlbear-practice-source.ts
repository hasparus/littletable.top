export const trackerOrigin = "https://initiative-tracker.owlbear.rodeo";
export const fixtureOrigin = "http://127.0.0.1:4329";

export function trackerOrigins(page: URL) {
  return page.hostname === "127.0.0.1" && page.protocol === "http:"
    ? [trackerOrigin, fixtureOrigin]
    : [trackerOrigin];
}
