import type { Editor } from "tldraw";

import type { LandingCopy } from "./front-copy";

import { BOARDS_SIGN_IN } from "./front-page";

export function landingPreview(copy: LandingCopy) {
  const note = document.createElement("section");
  note.dataset.landingPreview = "";
  note.setAttribute("aria-label", copy.publicBoard);
  for (const paragraph of copy.publicStory) {
    const p = document.createElement("p");
    p.textContent = paragraph;
    note.append(p);
  }
  const footer = document.createElement("footer");
  const signIn = document.createElement("a");
  signIn.href = BOARDS_SIGN_IN;
  signIn.textContent = copy.signIn;
  footer.append(copy.publicExpiry, document.createElement("br"), signIn, copy.publicSignInSuffix);
  note.append(footer);
  return note;
}

/** Match the prerender before handing the fixed layout over to the canvas camera. */
export function fitPublicBoardIntro(editor: Editor) {
  const preview = document.querySelector<HTMLElement>("[data-landing-preview]");
  if (!preview) return;
  const { x, y, width } = preview.getBoundingClientRect();
  const style = getComputedStyle(preview);
  const viewport = editor.getViewportScreenBounds();
  const zoom = width / Number(style.getPropertyValue("--landing-width"));
  editor.setCamera({
    x: (x - viewport.x) / zoom - Number(style.getPropertyValue("--landing-left")),
    y: (y - viewport.y) / zoom - Number(style.getPropertyValue("--landing-top")),
    z: zoom,
  });
}
