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

  it("splits and removes the last original slot in each group", () => {
    const split: number[][] = [];
    const removed: number[][] = [];
    const list = ConstituentList({
      sid: 42,
      constituents: mixed,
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
    expect(split).toEqual([
      [42, 11],
      [42, 15],
      [42, 7],
    ]);
    expect(removed).toEqual(split);
  });
});
