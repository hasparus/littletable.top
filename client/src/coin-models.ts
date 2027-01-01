import type { Model } from "./dice-renderer";

import polonie from "./coin-polonie.webp";
import sulla from "./coin-sulla.webp";
import { coin } from "./dice-coin";
import { meshOf } from "./dice-mesh";

const MINTS = [
  {
    relief: polonie,
    radii: [
      0.946, 0.949, 0.94, 0.946, 0.973, 0.976, 0.973, 0.967, 0.964, 0.958, 0.94, 0.945, 0.985, 1,
      0.991, 0.963, 0.925, 0.918, 0.913, 0.901, 0.896, 0.907, 0.925, 0.952, 0.967, 0.973, 0.957,
      0.915, 0.886, 0.888, 0.919, 0.938,
    ],
  },
  {
    relief: sulla,
    radii: [
      0.978, 0.985, 0.986, 0.974, 0.974, 0.969, 0.962, 0.959, 0.959, 0.967, 0.982, 0.993, 1, 0.999,
      0.991, 0.986, 0.986, 0.983, 0.974, 0.97, 0.971, 0.976, 0.971, 0.953, 0.948, 0.962, 0.982,
      0.993, 0.993, 0.991, 0.987, 0.973,
    ],
  },
];

export async function loadCoins() {
  return Promise.all(
    MINTS.map(async ({ radii, relief }) => {
      const atlas = new Image();
      atlas.src = relief;
      await atlas.decode();
      const shape = coin(radii);
      return {
        atlas,
        coat: 0,
        core: shape.core,
        mesh: meshOf(shape),
        metal: true,
        rounding: shape.r,
        smooth: 0,
      } satisfies Model;
    }),
  );
}
