import { pageIdValidator } from "@tldraw/tlschema";
import { T } from "@tldraw/validate";

export const MAX_SUMMON_BYTES = 1024;

/** A point on a page, bounded so JSON stays exact. */
export const coordinate = T.number.check((value) => {
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new Error("View is out of bounds");
});

const viewFields = {
  page: pageIdValidator,
  x: coordinate,
  y: coordinate,
  zoom: T.number.check((value) => {
    if (value < 0.001 || value > 1000) throw new Error("Zoom is out of bounds");
  }),
};

export function canSummon({ owner, role }: { owner: boolean; role?: string }) {
  return owner || role === "manager";
}

/** A page and the point at the middle of the screen, so it fits any screen size. */
export const boardView = T.object(viewFields);
export type BoardView = T.TypeOf<typeof boardView>;
export const summonRequest = T.object({ target: T.string, ...viewFields });
export type SummonRequest = T.TypeOf<typeof summonRequest>;
export const summonMessage = T.object({ type: T.literal("summon"), ...viewFields });
