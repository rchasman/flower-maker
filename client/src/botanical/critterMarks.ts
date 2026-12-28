import { BED_TOP } from "../canvas/garden.ts";
import type { Critter, Species } from "./ecology.ts";
import { PALETTE } from "./inks.ts";
import type { Plot } from "./marks.ts";

const shadowRadii: Partial<Record<Species, number>> = {
  songbird: 5,
  swallow: 5,
  kite: 8,
  heron: 9,
};

export function appendCritterShadows(
  put: Plot,
  critters: readonly Critter[],
  occupied: (x: number, y: number) => boolean,
  height: number,
): void {
  const top = Math.floor(height * BED_TOP);
  const pixels: [number, number][] = [];
  for (const c of critters) {
    if (c.shadowY === undefined || !Number.isFinite(c.x + c.shadowY)) continue;
    const radius = shadowRadii[c.species];
    if (radius === undefined) continue;
    for (let j = -1; j <= 1; j++) {
      const y = Math.round(c.shadowY) + j;
      if (y < top) continue;
      const span = radius - 2 * Math.abs(j);
      for (let i = -span; i <= span; i++) {
        const x = Math.round(c.x) + i;
        if (((x + y) & 1) === 0 && !occupied(x, y)) pixels.push([x, y]);
      }
    }
  }
  // All occupancy reads precede writes so Blood never flushes between pixels.
  for (const [x, y] of pixels) put(x, y, PALETTE[6]!, true);
}

// Rows face right. Digits select pigments; dots leave the paper exposed.
type Sprite = readonly string[];
const silhouettes: Record<Species, [Sprite, Sprite]> = {
  bee: [
    [".2.", "10."],
    ["...", "10."],
  ],
  ladybug: [
    [".020.", "01001", ".1.1."],
    [".020.", "01001", "1.1.."],
  ],
  bumblebee: [
    [".22..", "10101", ".101."],
    [".....", "10101", ".121."],
  ],
  firefly: [
    [".....", ".011.", "....."],
    [".2...", "2011.", ".2..."],
  ],
  snail: [
    [".000...", "01101.1", "0010.2.", ".00022.", "222222."],
    [".000...", "0110...", "00101.1", ".00022.", ".222222"],
  ],
  beetle: [
    [".1..1..", ".02001.", "1001011", "..1.1.."],
    ["..1..1.", ".02001.", "1001011", ".1.1..."],
  ],
  hummingbird: [
    [".22......", "..22.00..", "...000000", "..0011...", "00......."],
    [".........", ".....00..", "222000000", "..0011...", "00......."],
  ],
  damselfly: [
    ["..0.0....", "...0.0...", "211111122", ".....2..."],
    [".........", "..0000...", "211111122", "...00.0.."],
  ],
  heron: [
    [
      "...11............",
      "....100..........",
      ".....100...100...",
      "......100.0001222",
      "11111000000......",
      "......111........",
      ".................",
    ],
    [
      ".................",
      ".................",
      "...........100...",
      "......000.0001222",
      "11111000000......",
      ".....1001........",
      "...1110..........",
    ],
  ],
  butterfly: [
    ["01.10", "10201", ".121."],
    [".0.0.", ".121.", "..2.."],
  ],
  moth: [
    [".0.0.", "01210", "10.01"],
    [".1.1.", ".020.", "..2.."],
  ],
  frog: [
    ["...2.", ".1001", "10110"],
    ["...2.", "..000", "11.1."],
  ],
  dragonfly: [
    [".0...0.", "..0.0..", "2211112", "..0.0.."],
    [".......", ".00.00.", "2211112", ".0...0."],
  ],
  songbird: [
    ["0.....0", ".0...0.", "..0101.", "..22..."],
    [".......", "00...00", "..0101.", ".22...."],
  ],
  swallow: [
    [".0......0", "..0....0.", "2..0110..", ".2221....", "2........"],
    [".........", "..00..000", "2..0110..", ".2221....", "2........"],
  ],
  kite: [
    [
      "00.........00",
      "..00.....00..",
      "....01110....",
      ".....202.....",
      "....22.......",
    ],
    [
      ".............",
      "0000.....0000",
      "....01110....",
      ".....202.....",
      "....22.......",
    ],
  ],
};
export function appendCritters(
  put: Plot,
  lit: Plot,
  critters: readonly Critter[],
  behind: boolean,
): void {
  for (const c of critters) {
    if (c.behind !== behind || !Number.isFinite(c.x + c.y)) continue;
    const rows = silhouettes[c.species][c.pose & 1]!;
    const x = Math.round(c.x),
      y = Math.round(c.y);
    const plot = behind ? put : lit;
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j]!;
      for (let i = 0; i < row.length; i++) {
        const pigment = row.charCodeAt(i) - 48;
        if (pigment < 0) continue;
        plot(
          x + c.dir * (i - (row.length >> 1)),
          y + j - (rows.length >> 1),
          c.inks[pigment] ?? c.inks[0] ?? PALETTE[12]!,
          behind,
        );
      }
    }
  }
}
