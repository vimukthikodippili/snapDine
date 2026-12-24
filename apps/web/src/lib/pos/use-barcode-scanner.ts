"use client";

import { useEffect, useRef } from "react";

// USB / Bluetooth barcode scanners "type" the code very fast and finish with
// Enter. A burst of keys (each < `maxGapMs` apart, at least `minLength`
// long) ending in Enter is a scan; normal typing is far slower. Keys typed
// into a text field are left alone — the cashier may be searching.

export interface ScannerOptions {
  onScan: (code: string) => void;
  enabled?: boolean;
  minLength?: number;
  maxGapMs?: number;
}

export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (target as HTMLInputElement).type;
  // A scanner aimed at a focused button / checkbox still counts as a scan.
  return !["button", "checkbox", "radio", "submit", "reset"].includes(type);
}

/** Pure detector, so the timing rules are testable without a DOM. */
export function createScanDetector({ minLength = 6, maxGapMs = 40 } = {}) {
  let buffer = "";
  let last = 0;
  return {
    /** Feed one key; returns the scanned code when a burst ends in Enter. */
    key(key: string, at: number): string | null {
      const gap = at - last;
      last = at;
      if (key === "Enter") {
        const code = buffer;
        buffer = "";
        return code.length >= minLength && gap <= maxGapMs * 4 ? code : null;
      }
      if (key.length !== 1) return null;
      buffer = gap > maxGapMs ? key : buffer + key;
      return null;
    },
    reset() {
      buffer = "";
    },
  };
}

export function useBarcodeScanner({ onScan, enabled = true, minLength = 6, maxGapMs = 40 }: ScannerOptions) {
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    const detector = createScanDetector({ minLength, maxGapMs });
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditable(event.target)) {
        detector.reset();
        return;
      }
      const code = detector.key(event.key, event.timeStamp || performance.now());
      if (code) {
        event.preventDefault();
        handler.current(code);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, minLength, maxGapMs]);
}

/** A short "beep" for a good / bad scan (Web Audio; silent if blocked). */
export function beep(ok = true) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 1320 : 220;
    gain.gain.value = 0.05;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
    osc.onended = () => void ctx.close();
  } catch {
    // Audio is a nicety; never break a sale over it.
  }
}
