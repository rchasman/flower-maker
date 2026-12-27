import { describe, expect, test } from "bun:test";
import { landingGateState, signedInLoadStage } from "./loadStage.ts";

const base = {
  authRestoring: false,
  isAuthenticated: true,
  state: "connected" as const,
  claimPending: false,
};

describe("signedInLoadStage", () => {
  test("waits on the session while auth restores, before it knows who you are", () => {
    expect(
      signedInLoadStage({
        ...base,
        authRestoring: true,
        isAuthenticated: false,
        state: "disconnected",
      }),
    ).toBe("session");
  });

  test("leaves a first-time anonymous visitor on the ordinary landing", () => {
    expect(
      signedInLoadStage({
        ...base,
        isAuthenticated: false,
        returningSession: false,
        state: "connecting",
      }),
    ).toBeNull();
  });

  test("greets a returning anonymous visitor while reconnecting", () => {
    expect(
      signedInLoadStage({
        ...base,
        isAuthenticated: false,
        returningSession: true,
        state: "connecting",
      }),
    ).toBe("connecting");
    expect(
      signedInLoadStage({
        ...base,
        isAuthenticated: false,
        returningSession: true,
        state: "connected",
        claimPending: true,
      }),
    ).toBeNull();
    expect(
      signedInLoadStage({
        ...base,
        isAuthenticated: false,
        returningSession: true,
        state: "error",
      }),
    ).toBe("error");
  });

  test("holds through the reconnect that swaps the anonymous token for OIDC", () => {
    expect(signedInLoadStage({ ...base, state: "disconnected" })).toBe(
      "connecting",
    );
    expect(signedInLoadStage({ ...base, state: "connecting" })).toBe(
      "connecting",
    );
  });

  test("holds while the anonymous identity is claimed", () => {
    expect(signedInLoadStage({ ...base, claimPending: true })).toBe("claiming");
  });

  test("reports an unreachable database instead of spinning", () => {
    expect(signedInLoadStage({ ...base, state: "error" })).toBe("error");
  });

  test("releases a signed-in visitor once connected and claimed", () => {
    expect(signedInLoadStage(base)).toBeNull();
  });
});

describe("landingGateState", () => {
  test("hides name entry while connecting to the garden", () => {
    expect(landingGateState("connecting", false)).toBe("connecting");
    expect(landingGateState("connecting", true)).toBe("connecting");
  });

  test("shows name entry only once connected with a live connection", () => {
    expect(landingGateState("connected", true)).toBe("entry");
    expect(landingGateState("connected", false)).toBe("error");
  });

  test("hides name entry when disconnected or errored", () => {
    expect(landingGateState("disconnected", false)).toBe("error");
    expect(landingGateState("error", false)).toBe("error");
  });
});
