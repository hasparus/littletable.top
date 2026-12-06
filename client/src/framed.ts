/** Another site shows this page in a frame. */
export const framed = globalThis.self !== globalThis.top;

/**
 * Leaves the board. Only board pages may be framed, so from a frame the other
 * page opens in a new tab.
 */
export function leaveTo(href: string) {
  if (framed) window.open(href, "_blank", "noopener");
  else location.assign(href);
}
