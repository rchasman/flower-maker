import { describe, expect, spyOn, test } from "bun:test";
import { Identity, Timestamp } from "spacetimedb";
import * as connection from "./connection.ts";
import {
  gardenBed,
  sessionDeleteHandler,
  setCanvasViewport,
  toCanvasPosition,
  toServerPosition,
} from "./bridge.ts";

test("only a deleted own design wilts before simulation removal", () => {
  const owner = new Identity(1n);
  const identity = spyOn(connection, "getMyIdentity").mockReturnValue(owner);
  const events: string[] = [];
  const onDelete = sessionDeleteHandler(
    { remove_flower: sid => events.push(`remove ${sid}`) },
    { wiltOut: sid => events.push(`wilt ${sid}`) },
  );
  const session = {
    owner,
    createdAt: new Timestamp(0n),
    prompt: "rose",
    canvasX: 50,
    canvasY: 50,
    arrangementLevel: 1,
    flowerCount: 1,
    generation: 0,
  };
  try {
    onDelete(null, { ...session, id: 7n, status: { tag: "Designing" } });
    onDelete(null, { ...session, id: 8n, status: { tag: "Complete" } });
    onDelete(null, {
      ...session,
      owner: new Identity(2n),
      id: 9n,
      status: { tag: "Designing" },
    });
    expect(events).toEqual(["wilt 7", "remove 7", "remove 8", "remove 9"]);
  } finally {
    identity.mockRestore();
  }
});
describe("garden bed positions", () => {
  test("a position dropped on the canvas comes back where it was dropped", () => {
    const viewports: [number, number][] = [
      [800, 600],
      [1502, 812],
      [390, 844],
    ];
    const drifted = viewports.flatMap(([w, h]) => {
      setCanvasViewport(w, h);
      return [
        [12.5, 3],
        [50, 50],
        [99, 87.25],
      ].flatMap(([cx, cy]) => {
        const [x, y] = toCanvasPosition(cx!, cy!);
        const [backX, backY] = toServerPosition(x, y);
        return Math.abs(backX - cx!) < 1e-6 && Math.abs(backY - cy!) < 1e-6
          ? []
          : [{ w, h, cx, cy, backX, backY }];
      });
    });
    expect(drifted).toEqual([]);
  });

  test("every server position stands a plant inside the bed", () => {
    setCanvasViewport(1502, 812);
    const bed = gardenBed();
    const corners = [
      [0, 0],
      [100, 100],
    ].map(([cx, cy]) => toCanvasPosition(cx!, cy!));
    expect(corners).toEqual([
      [bed.left, bed.top],
      [bed.right, bed.bottom],
    ]);
    expect(bed.top).toBeGreaterThan(812 * 0.3);
  });
});
