"use client";

import type { Availability } from "@snapdine/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";

/**
 * Live "tables available" for restaurants currently on screen: polls the
 * light availability endpoint every `intervalMs` for the slugs that are
 * visible, pauses while the tab is hidden, and refreshes on return.
 */
export function useLiveAvailability(intervalMs = 30_000) {
  const visible = useRef(new Set<string>());
  const [live, setLive] = useState<Record<string, Availability>>({});

  const poll = useCallback(async () => {
    if (document.visibilityState === "hidden" || !visible.current.size) return;
    const slugs = [...visible.current].slice(0, 50);
    try {
      const next = await apiFetch<Record<string, Availability>>(
        `/public/availability?slugs=${encodeURIComponent(slugs.join(","))}`,
      );
      setLive((prev) => ({ ...prev, ...next }));
    } catch {
      // Offline or throttled: keep showing the last known state.
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(poll, intervalMs);
    const onVisible = () => document.visibilityState === "visible" && void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [poll, intervalMs]);

  /** Attach to a card: tracks whether it's in the viewport. */
  const observe = useCallback((slug: string) => {
    return (el: Element | null) => {
      if (!el || typeof IntersectionObserver === "undefined") return;
      const observer = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting) visible.current.add(slug);
        else visible.current.delete(slug);
      });
      observer.observe(el);
    };
  }, []);

  return { live, observe, poll };
}
