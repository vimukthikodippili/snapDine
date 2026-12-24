import { describe, expect, it } from "vitest";
import { applyBoardEvent, fromSnapshot } from "./board";

describe("pickup board", () => {
  const start = fromSnapshot({ restaurantName: "Bean There", preparing: [12, 3, 7], ready: [5], serverTime: "" });

  it("sorts columns and never shows a token twice", () => {
    expect(start).toEqual({ preparing: [3, 7, 12], ready: [5] });
    expect(fromSnapshot({ restaurantName: "", preparing: [4, 5], ready: [5], serverTime: "" })).toEqual({ preparing: [4], ready: [5] });
  });

  it("moves a token to Ready and asks for a chime once", () => {
    const first = applyBoardEvent(start, { token: 7, state: "READY" });
    expect(first.state).toEqual({ preparing: [3, 12], ready: [5, 7] });
    expect(first.becameReady).toBe(true);
    // A repeated READY (reconnect, duplicate) doesn't chime again.
    expect(applyBoardEvent(first.state, { token: 7, state: "READY" }).becameReady).toBe(false);
  });

  it("adds new orders to Preparing and removes collected ones", () => {
    const added = applyBoardEvent(start, { token: 13, state: "PREPARING" }).state;
    expect(added.preparing).toEqual([3, 7, 12, 13]);
    const gone = applyBoardEvent(added, { token: 5, state: "GONE" });
    expect(gone.state.ready).toEqual([]);
    expect(gone.becameReady).toBe(false);
  });
});
