import { ROOT_X, ROOT_Y } from "./bake.ts";
import { engravedPlate } from "./canvasPress.ts";
import type { Instance } from "./placement.ts";
import { swayOffset } from "./wind.ts";

export interface CrownPoint {
  x: number;
  y: number;
  color: number;
  seed: number;
}

/** Screen-space crown position of an instance in virtual view pixels, including sway. */
export function crownOf(instance: Instance): CrownPoint {
  const { plate, seed, growth, bend, footX, footY, ambience } = instance;
  const { crownX, crownY } = engravedPlate(
    plate,
    seed,
    ambience?.bioPattern ?? "",
  );
  const up = (ROOT_Y - crownY) * growth;
  return {
    x:
      footX +
      (crownX - ROOT_X) * growth +
      swayOffset(bend, plate.reach * growth, up),
    y: footY - up,
    color: plate.ramps[9]!,
    seed,
  };
}
