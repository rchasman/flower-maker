// bun client/scripts/bake-template-tiles.ts [--force-new]
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { assembleSpec } from "../../api/flower/assemble.ts";
import { FAMILIES } from "../../api/flower/families.ts";
import { seedFromPrompt } from "../../api/flower/seed.ts";
import { bakePlant, ROOT_X, ROOT_Y } from "../src/botanical/bake.ts";
import { composeFrame } from "../src/botanical/canvasPress.ts";
import { unpackRgb } from "../src/botanical/inks.ts";
import { parsePlantTraits } from "../src/botanical/traits.ts";
import {
  TEMPLATES,
  templateSlug,
  type TemplateInfo,
} from "../src/data/templates.ts";

const directory = join(import.meta.dir, "../public/art/templates");
// Never infer overwrite permission from catalog order or category.
const procedural = new Set([
  "daffodil",
  "magnolia",
  "camellia",
  "anemone",
  "lavender",
  "poppy",
  "columbine",
  "foxglove",
  "water-lily",
  "lotus",
  "bird-of-paradise",
  "bleeding-heart",
  "passionflower",
  "protea",
  "wisteria",
  "bluebell",
  "morning-glory",
  "maidenhair-fern",
  "sundew",
  "echeveria",
]);
const size = 384;
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function render(template: TemplateInfo) {
  const seed = seedFromPrompt(template.name);
  const spec = assembleSpec({
    profile: FAMILIES[template.family],
    strangeness: "faithful",
    answers: {},
    stageOne: {
      family: template.family,
      template: template.name,
      strangeness: "faithful",
      mood: "Garden",
    },
    seed,
    template,
  });
  const traits = parsePlantTraits(JSON.stringify(spec), seed);
  const plate = bakePlant(traits, { scale: 1 });
  const { minX, maxX, minY, maxY } = plate.bounds;
  const growth = (size - 40) / Math.max(maxX - minX + 1, maxY - minY + 1);
  const pixels = new Uint32Array(size * size);
  composeFrame(
    pixels,
    new Uint32Array(pixels.length),
    { width: size, height: size },
    new Uint32Array(pixels.length),
    [plate],
    {
      instances: [
        {
          id: template.name,
          plate,
          tile: 0,
          part: "single",
          seed: traits.seed,
          footX: Math.round(size / 2 + (ROOT_X - (minX + maxX) / 2) * growth),
          footY: Math.round(size / 2 + (ROOT_Y - (minY + maxY) / 2) * growth),
          growth,
          bend: 0,
          alpha: 1,
          glow: 0,
        },
      ],
    },
  );

  // Match the original plates' two-pixel screen. Keep fine stems legible.
  const image = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const index = y * size + x;
      const { r, g, b } = unpackRgb(pixels[index]!);
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const threshold = (bayer[((y / 2) % 4) * 4 + ((x / 2) % 4)]! + 0.5) / 16;
      const value = Math.sqrt(luminance) > threshold ? 255 : 0;
      for (const offset of [index, index + 1, index + size, index + size + 1]) {
        image.data.fill(value, offset * 4, offset * 4 + 3);
        image.data[offset * 4 + 3] = 255;
      }
    }
  }
  return PNG.sync.write(image);
}

const force = Bun.argv.includes("--force-new");
for (const template of TEMPLATES) {
  const slug = templateSlug(template);
  const path = join(directory, `${slug}.dither.png`);
  const replace = force && procedural.has(slug);
  if (!replace && existsSync(path)) continue;
  writeFileSync(path, render(template), { flag: replace ? "w" : "wx" });
  console.log(slug);
}
