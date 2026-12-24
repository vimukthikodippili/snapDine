import type { BoardSnapshot, BoardTokenEvent } from "@snapdine/types";

// The pickup screen's state: two sorted columns of token numbers. Pure, so
// the rules (a token is in one column at most; READY → chime) are testable.

export interface BoardState {
  preparing: number[];
  ready: number[];
}

const sorted = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);

export const fromSnapshot = (s: BoardSnapshot): BoardState => ({
  preparing: sorted(s.preparing.filter((t) => !s.ready.includes(t))),
  ready: sorted(s.ready),
});

/** Applies one live update; `becameReady` tells the screen to chime. */
export function applyBoardEvent(state: BoardState, e: BoardTokenEvent): { state: BoardState; becameReady: boolean } {
  const preparing = state.preparing.filter((t) => t !== e.token);
  const ready = state.ready.filter((t) => t !== e.token);
  if (e.state === "PREPARING") preparing.push(e.token);
  if (e.state === "READY") ready.push(e.token);
  return {
    state: { preparing: sorted(preparing), ready: sorted(ready) },
    becameReady: e.state === "READY" && !state.ready.includes(e.token),
  };
}
