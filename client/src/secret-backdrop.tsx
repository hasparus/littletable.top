import { react, type Editor } from "tldraw";

export function carryTool(from: Editor, to: Editor) {
  const tool = from.getCurrentToolId();
  const state = from.getInstanceState();
  from.complete();
  from.blur();
  to.updateInstanceState({
    isToolLocked: state.isToolLocked,
    opacityForNextShape: state.opacityForNextShape,
    stylesForNextShape: state.stylesForNextShape,
  });
  to.setCurrentTool(tool);
  // WARNING: Wheel gestures need editor focus even while the layer button owns DOM focus.
  to.focus({ focusContainer: false });
}

export function openOverlay(shared: Editor, secret: Editor) {
  const page = shared.getCurrentPage();
  if (!secret.getPage(page.id)) {
    if (secret.getPages().length >= secret.options.maxPages) return false;
    secret.createPage({ id: page.id, name: page.name });
  }
  if (secret.getCurrentPageId() !== page.id) secret.setCurrentPage(page.id);
  secret.setCamera(shared.getCamera(), { immediate: true });
  carryTool(shared, secret);
  return true;
}

export function alignLayers(front: Editor, backdrop: Editor) {
  const container = backdrop.getContainer();
  const stop = react("align backdrop canvas", () => {
    const page = front.getCurrentPageId();
    const visible = backdrop.getPage(page) !== undefined;
    container.style.visibility = visible ? "" : "hidden";
    if (!visible) return;
    if (page !== backdrop.getCurrentPageId()) {
      backdrop.run(() => backdrop.setCurrentPage(page), { history: "ignore" });
    }
    backdrop.setCamera(front.getCamera(), { immediate: true });
  });
  return () => {
    stop();
    container.style.visibility = "";
  };
}
