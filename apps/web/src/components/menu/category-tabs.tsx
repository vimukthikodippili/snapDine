"use client";

import { cn } from "@snapdine/ui";
import { useEffect, useRef, useState } from "react";

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Scroll-spy: which section is at the top of the screen right now. Sections
 * report through an IntersectionObserver watching a thin band just under the
 * sticky header, so the active tab changes exactly as a heading passes it.
 */
export function useScrollSpy(ids: string[], topOffset: number): [string | null, (id: string) => void] {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  // While a tap-triggered smooth scroll runs, ignore the sections it flies past.
  const lockUntil = useRef(0);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !ids.length) return;
    const visible = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => visible.set(e.target.id, e.isIntersecting));
        if (Date.now() < lockUntil.current) return;
        const first = ids.find((id) => visible.get(id));
        if (first) setActive(first);
      },
      // A band from just below the sticky bar down to 60% from the bottom.
      { rootMargin: `-${topOffset + 1}px 0px -60% 0px`, threshold: 0 },
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [ids, topOffset]);

  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    setActive(id);
    lockUntil.current = Date.now() + 800;
    const y = el.getBoundingClientRect().top + window.scrollY - topOffset;
    window.scrollTo({ top: y, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };
  return [active, jump];
}

export function CategoryTabs({
  categories,
  active,
  onSelect,
}: {
  categories: Array<{ id: string; name: string }>;
  active: string | null;
  onSelect: (id: string) => void;
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>());

  // Keep the active tab in view as the page scrolls.
  useEffect(() => {
    if (!active) return;
    refs.current.get(active)?.scrollIntoView?.({
      inline: "center",
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [active]);

  return (
    <nav aria-label="Menu categories" className="scrollbar-none -mx-4 flex gap-1 overflow-x-auto px-4">
      {categories.map((category) => {
        const selected = active === category.id;
        return (
          <button
            key={category.id}
            ref={(el) => {
              if (el) refs.current.set(category.id, el);
            }}
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={() => onSelect(category.id)}
            className={cn(
              "relative shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition-colors",
              selected ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {category.name}
          </button>
        );
      })}
    </nav>
  );
}
