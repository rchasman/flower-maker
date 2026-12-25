import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { join } from "node:path";
import {
  TEMPLATES,
  templateArtUrl,
  templatePrompt,
  templateSlug,
  templatesByCategory,
} from "./templates.ts";

const ART_DIR = join(import.meta.dir, "../../public/art/templates");

describe("templates", () => {
  test("the picker includes every template once across all categories", () => {
    const groups = templatesByCategory();
    const wild = groups.find(group => group.category === "wild");
    expect(wild?.label).toBe("Wild & Rare");
    expect(wild?.templates).toHaveLength(25);
    const exotic = groups.find(group => group.category === "exotic");
    expect(exotic?.label).toBe("Exotic & Oddities");
    expect(exotic?.templates).toHaveLength(14);
    expect(
      groups.flatMap(group => group.templates.map(templateSlug)).sort(),
    ).toEqual(TEMPLATES.map(templateSlug).sort());
  });

  test("slugs are file-safe and unique", () => {
    const slugs = TEMPLATES.map(templateSlug);
    slugs.map(slug => expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/));
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  test("prompts carry the taxonomy and ask for one stem", () => {
    TEMPLATES.map(t => {
      const prompt = templatePrompt(t);
      expect(prompt).toContain(t.scientific);
      expect(prompt).toContain(t.family);
      expect(prompt).toContain("exactly one stem");
      if (t.inflorescence) {
        expect(prompt.toLowerCase()).toContain(t.inflorescence.toLowerCase());
      }
    });
  });

  test("every tile is a 384px opaque black and white plate", () => {
    for (const template of TEMPLATES) {
      const path = join(ART_DIR, `${templateSlug(template)}.dither.png`);
      const { width, height, data } = PNG.sync.read(readFileSync(path));
      expect([width, height]).toEqual([384, 384]);
      const colors = new Set<number>();
      for (let i = 0; i < data.length; i += 4) colors.add(data.readUInt32BE(i));
      expect(colors, template.name).toEqual(new Set([0x000000ff, 0xffffffff]));
    }
    expect(templateArtUrl(TEMPLATES[0]!)).toMatch(
      /^\/art\/templates\/[a-z0-9-]+\.dither\.png$/,
    );
  });
});
