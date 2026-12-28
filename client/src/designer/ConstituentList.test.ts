import { describe, expect, it, spyOn } from "bun:test";
import * as utils from "../lib/utils.ts";
import { Children, isValidElement, type ReactNode } from "react";
import { ConstituentList, groupConstituents } from "./ConstituentList.tsx";

function flower(index: number, name: string, shape?: string) {
  return {
    index,
    spec: JSON.stringify({ name, petals: { layers: [{ shape }] } }),
  };
}

const mixed = [
  flower(2, "Rose", "round"),
  flower(4, "Iris"),
  flower(7, "Rose", "pointed"),
  flower(11, "Rose", "round"),
  flower(15, "Iris"),
];

function clickGroupActions(constituents: typeof mixed) {
  const split: number[][] = [];
  const removed: number[][] = [];
  const list = ConstituentList({
    sid: 42,
    constituents,
    onSplitConstituent: (sid, index) => split.push([sid, index]),
    onRemoveConstituent: (sid, index) => removed.push([sid, index]),
  });
  function clickActions(node: ReactNode) {
    Children.forEach(node, child => {
      if (
        !isValidElement<{ children?: ReactNode; onClick?: () => void }>(child)
      )
        return;
      if (child.type === "button") child.props.onClick?.();
      else clickActions(child.props.children);
    });
  }
  clickActions(list);
  return { split, removed };
}

describe("groupConstituents", () => {
  it("parses repeated YAML once but keeps fallback names local to their slots", () => {
    const spec = "petals: { layers: [{ shape: star }] }";
    const parse = spyOn(utils, "parseSpec");
    try {
      groupConstituents([{ index: 0, spec }]);
      const groups = groupConstituents([
        { index: 2, spec },
        { index: 8, spec },
      ]);
      expect(groups.map(g => [g.name, g.shape])).toEqual([
        ["Flower 3", "star"],
        ["Flower 9", "star"],
      ]);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
    }
  });

  it("uses the taxonomy common name before species when name is absent", () => {
    const spec = "taxonomy: { common_name: Rose }\nspecies: Rosa gallica";
    expect(groupConstituents([{ index: 3, spec }])[0]?.name).toBe("Rose");
  });

  it("keeps first-seen order and counts only matching names and shapes", () => {
    const groups = groupConstituents(mixed);
    expect(
      groups.map(({ name, shape, count, indices }) => [
        name,
        shape,
        count,
        indices,
      ]),
    ).toEqual([
      ["Rose", "round", 2, [2, 11]],
      ["Iris", undefined, 2, [4, 15]],
      ["Rose", "pointed", 1, [7]],
    ]);
    expect(new Set(groups.map(group => group.key)).size).toBe(3);
  });

  it("targets the exact slots for same-shaped roses of different colors", () => {
    const red = { r: 1, g: 0, b: 0 };
    const blue = { r: 0, g: 0, b: 1 };
    const rose = (index: number, color: unknown) => ({
      index,
      spec: JSON.stringify({
        name: "Rose",
        petals: { layers: [{ shape: "round", color }] },
      }),
    });
    const roses = [
      rose(2, red),
      rose(5, { stops: [{ color: blue }] }),
      rose(8, { stops: [{ color: red }] }),
    ];
    expect(groupConstituents(roses).map(group => group.indices)).toEqual([
      [2, 8],
      [5],
    ]);
    const { split, removed } = clickGroupActions(roses);
    expect(split).toEqual([
      [42, 8],
      [42, 5],
    ]);
    expect(removed).toEqual(split);
  });

  it("keeps nearby shades separate even when they round to the same 4-bit color", () => {
    const rose = (index: number, r: number) => ({
      index,
      spec: `name: Rose\npetals: { layers: [{ shape: round, color: { r: ${r}, g: 0, b: 0 } }] }`,
    });
    const { split, removed } = clickGroupActions([rose(3, 0.5), rose(6, 0.56)]);
    expect(split).toEqual([
      [42, 3],
      [42, 6],
    ]);
    expect(removed).toEqual(split);
  });

  it("splits and removes the last original slot in each group", () => {
    const { split, removed } = clickGroupActions(mixed);
    expect(split).toEqual([
      [42, 11],
      [42, 15],
      [42, 7],
    ]);
    expect(removed).toEqual(split);
  });
});
