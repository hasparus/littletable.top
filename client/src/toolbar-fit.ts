const TOOL_PITCH_PX = 44;
// WARNING: tldraw also shows the last tool picked from More, so n fitted tools take n + 2 buttons.
export const toolbarWidth = (items: number) => (items + 2) * TOOL_PITCH_PX + 4;
export const TOOLBAR_FIT = {
  maxItems: 8,
  maxSizePx: toolbarWidth(8),
  minItems: 1,
  minSizePx: toolbarWidth(1),
};
export const PHONE_TOOLBAR_FIT = { ...TOOLBAR_FIT, maxItems: 4, minItems: 4 };
