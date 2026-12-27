import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Where the chat panel scrolls, its mission header sticks to the upper edge and its composer to the lower one. The browser
 * scrolls a control that gets the keyboard focus only as far as the panel's edge, so it came to rest under them. This tells
 * the panel how much each covers (`scroll-padding-block` in chatDetails.css). Written on the element, not kept as state, so a
 * measurement never causes a render.
 */
export function useStickyEdges(): RefObject<HTMLDivElement> {
  const panel = useRef<HTMLDivElement>(null);
  const watched = useRef<{ parts: (Element | null)[]; watch: ResizeObserver | null }>({ parts: [], watch: null });
  // After every render: the header and the composer can be drawn anew. Nothing happens while they are the same elements.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const child = (name: string) => (Array.from(el.children) as HTMLElement[]).find((e) => e.classList.contains(name)) ?? null;
    const head = child("hp-mission"), foot = child("hps-input-area");
    const parts = [el, head, foot];
    if (watched.current.watch && parts.every((p, i) => p === watched.current.parts[i])) return;
    watched.current.watch?.disconnect();
    const covers = (e: HTMLElement | null) => `${e && getComputedStyle(e).position === "sticky" ? e.offsetHeight : 0}px`;
    // layout-loop-ok: writes a style value on the element, no React state; the space for scrolling to a control changes no size.
    const fit = () => {
      el.style.setProperty("--hps-edge-top", covers(head));
      el.style.setProperty("--hps-edge-bottom", covers(foot));
    };
    const watch = new ResizeObserver(fit);
    for (const part of parts) if (part) watch.observe(part);
    watched.current = { parts, watch };
    fit();
  });
  useLayoutEffect(() => () => { watched.current.watch?.disconnect(); watched.current = { parts: [], watch: null }; }, []);
  return panel;
}
