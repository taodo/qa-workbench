import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

/**
 * Switching views inside Workbench: the panel (`.panel`) is the scroll container, the sticky status strip (`.strip`) is its fixed header,
 * and `nav.views` sits above the chosen section. After a switch the first content of the new section must be shown just below the strip.
 * - Already visible (below the strip, not at the very bottom of the panel): keep the position, scroll nothing.
 * - Otherwise scroll the panel (and only the panel; never scrollIntoView, which would also scroll the page) by exactly the missing distance.
 * - The new view often fills in a moment later (report loads, lists render): for a short settle window the alignment is repeated when the
 *   panel's height changes, until the reader scrolls or something else scrolls the panel deliberately.
 */
const MIN_CONTENT = 120;   // px of the new section that must show below the nav to count as "visible"
const SETTLE_MS = 1500;

export function sectionDelta(panel: HTMLElement): number {
  const strip = panel.querySelector<HTMLElement>('.strip');
  const nav = panel.querySelector<HTMLElement>('nav.views');
  if (!nav) return 0;
  const box = panel.getBoundingClientRect();
  const stripBottom = strip ? Math.max(strip.getBoundingClientRect().bottom, box.top) : box.top;
  const top = nav.getBoundingClientRect().bottom;   // the first content of the section follows the nav (flex gap only)
  const visible = top >= stripBottom - 1 && top <= box.bottom - MIN_CONTENT;
  return visible ? 0 : Math.round(top - stripBottom);
}

export interface ViewAlign { cancel: () => void }

export function useViewAlign(panel: RefObject<HTMLElement | null>, key: string): { current: ViewAlign } {
  const handle = useRef<ViewAlign>({ cancel: () => {} });
  const lastKey = useRef(key);
  useLayoutEffect(() => {
    handle.current.cancel();
    const el = panel.current;
    if (!el) return;
    const changed = lastKey.current !== key;
    lastKey.current = key;
    if (!changed) return;
    let expected = el.scrollTop, height = el.scrollHeight, frame = 0, done = false;
    const apply = () => {
      const delta = sectionDelta(el);
      if (delta) { el.scrollTop += delta; }
      expected = el.scrollTop; height = el.scrollHeight;
    };
    const stop = () => {
      if (done) return;
      done = true; cancelAnimationFrame(frame);
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) el.removeEventListener(type, stop);
      el.removeEventListener('scroll', onScroll);
    };
    // Something other than this alignment moved the panel (the reader, or an intentional scrollIntoView inside the view): leave it alone.
    const onScroll = () => {
      const clamped = el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
      if (Math.abs(el.scrollTop - expected) > 2 && !clamped) stop();
    };
    handle.current = { cancel: stop };
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) el.addEventListener(type, stop, { passive: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    apply();
    const started = performance.now();
    const tick = () => {
      if (done) return;
      if (performance.now() - started > SETTLE_MS) { stop(); return; }
      if (el.scrollHeight !== height) apply();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return stop;
  }, [key, panel]);
  return handle;
}
