import type Lenis from "lenis";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";

// One long page of sheets. Each sheet sticks when it reaches the top (a tall
// one when its bottom reaches the bottom of the screen), and the next sheet
// slides up over it while it dims. Lenis smooths the wheel and settles the
// page on a sheet's start when the scroll stops near it. A sheet mounts when
// it comes within reach and reports when it is really on screen (not covered),
// so a section starts its work only when someone looks at it.

export type SheetView = { mounted: boolean; inView: boolean };

/** Mount a sheet when its top is this many screens below the bottom of the screen. */
const MOUNT_AHEAD = 1.5;
/** A sheet is in view when this share of the screen shows it. */
const IN_VIEW = 0.4;
/** How dark a sheet gets when the next one fully covers it. */
const MAX_SHADE = 0.28;
/** Settle on a sheet's start when the scroll stops within this distance of it. */
const SNAP_DISTANCE = "25%";
const GLIDE_S = 1.1;
/** A late correction when a sheet above changed size during the glide. */
const CORRECT_S = 0.45;
const SETTLED_PX = 2;
const NATIVE_SETTLE_MS = 800;
/** After a jump lands, keep the target in place this long while sheets above finish loading. */
const PIN_MS = 2_000;
/** A focused element that was covered is brought to this height of the screen. */
const REVEAL_AT = 0.3;

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export type Scroller<P extends string> = {
  views: Record<P, SheetView>;
  /** The sheet that fills most of the screen. */
  current: P;
  /** Ref callbacks: the sheet, its shade, and the marker just before it (its unmoved position). */
  sheetRef: (page: P) => (el: HTMLElement | null) => void;
  shadeRef: (page: P) => (el: HTMLElement | null) => void;
  markRef: (page: P) => (el: HTMLElement | null) => void;
  scrollToPage: (page: P, opts?: { immediate?: boolean }) => void;
  /** Stop and restart the smooth scroll, e.g. while a dialog is open. */
  setPaused: (paused: boolean) => void;
};

export function useScroller<P extends string>(pages: readonly P[], initial: P): Scroller<P> {
  const sheets = useRef(new Map<P, HTMLElement>());
  const shades = useRef(new Map<P, HTMLElement>());
  const marks = useRef(new Map<P, HTMLElement>());
  const lenis = useRef<Lenis | undefined>(undefined);
  const firstShown = pages.indexOf(initial);
  const [views, setViews] = useState<Record<P, SheetView>>(
    () => Object.fromEntries(pages.map((p, i) => [p, { mounted: i <= firstShown, inView: p === initial }])) as Record<P, SheetView>,
  );
  const [current, setCurrent] = useState<P>(initial);
  // A section just jumped to: held in place until PIN_MS passes or the user scrolls.
  const pin = useRef<{ page: P; until: number } | undefined>(undefined);

  const measure = useCallback(() => {
    const vh = innerHeight;
    const list = pages.flatMap((p) => {
      const el = sheets.current.get(p);
      return el ? [{ page: p, el, rect: el.getBoundingClientRect() }] : [];
    });
    let best: { page: P; seen: number } | undefined;
    const next: Partial<Record<P, SheetView>> = {};
    list.forEach(({ page, el, rect }, i) => {
      // A tall sheet sticks by its bottom edge; a screen-high one by its top.
      const top = `${Math.min(0, vh - el.offsetHeight)}px`;
      if (el.style.getPropertyValue("--sheet-top") !== top) el.style.setProperty("--sheet-top", top);
      const nextTop = i + 1 < list.length ? list[i + 1].rect.top : Infinity;
      const seen = Math.max(0, Math.min(rect.bottom, nextTop, vh) - Math.max(rect.top, 0));
      const shade = shades.current.get(page);
      if (shade) shade.style.opacity = (clamp01((vh - nextTop) / vh) * MAX_SHADE).toFixed(3);
      next[page] = { mounted: rect.top < vh * (1 + MOUNT_AHEAD), inView: seen >= vh * IN_VIEW };
      if (!best || seen > best.seen) best = { page, seen };
    });
    setViews((old) => {
      let changed = false;
      const merged = { ...old };
      for (const p of pages) {
        const v = next[p];
        if (!v) continue;
        // Once mounted, a sheet stays mounted: its state and running work survive scrolling away.
        const view = { mounted: old[p].mounted || v.mounted, inView: v.inView };
        if (view.mounted !== old[p].mounted || view.inView !== old[p].inView) {
          merged[p] = view;
          changed = true;
        }
      }
      return changed ? merged : old;
    });
    if (best) setCurrent(best.page);
    const held = pin.current;
    if (held && performance.now() < held.until) {
      const mark = marks.current.get(held.page);
      const top = mark ? mark.getBoundingClientRect().top + scrollY : undefined;
      if (top !== undefined && Math.abs(top - scrollY) > SETTLED_PX) {
        if (lenis.current) lenis.current.scrollTo(top, { immediate: true, force: true });
        else scrollTo({ top });
      }
    }
  }, [pages]);

  // The user scrolling themselves ends any pin.
  useEffect(() => {
    const release = () => {
      pin.current = undefined;
    };
    const opts = { passive: true } as const;
    addEventListener("wheel", release, opts);
    addEventListener("touchstart", release, opts);
    addEventListener("keydown", release);
    return () => {
      removeEventListener("wheel", release);
      removeEventListener("touchstart", release);
      removeEventListener("keydown", release);
    };
  }, []);

  // Measure on scroll (native or Lenis, which scrolls the window), on resize,
  // and whenever a sheet's content changes size.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const resized = new ResizeObserver(onScroll);
    sheets.current.forEach((el) => resized.observe(el));
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    onScroll();
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
  }, [measure]);

  // The smooth glide and the settle, loaded only when motion is welcome.
  useEffect(() => {
    if (reducedMotion()) return;
    let alive = true;
    let teardown = () => {};
    void Promise.all([import("lenis"), import("lenis/snap")]).then(([{ default: LenisClass }, { default: Snap }]) => {
      if (!alive) return;
      const smooth = new LenisClass({ autoRaf: true, allowNestedScroll: true, duration: GLIDE_S, easing: easeOutCubic });
      const snap = new Snap(smooth, { type: "proximity", distanceThreshold: SNAP_DISTANCE, duration: 0.9, easing: easeOutCubic });
      const removers = [...sheets.current.values()].map((el) => snap.addElement(el, { align: ["start"] }));
      lenis.current = smooth;
      teardown = () => {
        removers.forEach((remove) => remove());
        snap.destroy();
        smooth.destroy();
        lenis.current = undefined;
      };
    });
    return () => {
      alive = false;
      teardown();
    };
  }, []);

  const scrollToPage = useCallback(
    (page: P, { immediate = false }: { immediate?: boolean } = {}) => {
      // Sheets above the target mount first, so their final size is known before the glide.
      const at = pages.indexOf(page);
      setViews((old) => {
        if (pages.every((p, i) => i > at || old[p].mounted)) return old;
        return Object.fromEntries(pages.map((p, i) => [p, { ...old[p], mounted: old[p].mounted || i <= at }])) as Record<P, SheetView>;
      });
      // The marker never sticks, so it gives the sheet's own place on the page.
      const target = () => {
        const mark = marks.current.get(page);
        return mark ? mark.getBoundingClientRect().top + scrollY : undefined;
      };
      // If a sheet above still grew during the glide (its data arrived), finish with a short correction.
      const correct = () => {
        pin.current = { page, until: performance.now() + PIN_MS };
        const top = target();
        if (top === undefined || Math.abs(top - scrollY) <= SETTLED_PX) return;
        if (lenis.current) lenis.current.scrollTo(top, { duration: CORRECT_S, easing: easeOutCubic, force: true });
        else scrollTo({ top });
      };
      pin.current = undefined;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const top = target();
          if (top === undefined) return;
          if (lenis.current) {
            lenis.current.scrollTo(top, { immediate, duration: GLIDE_S, easing: easeOutCubic, force: true, onComplete: correct });
          } else {
            scrollTo({ top, behavior: immediate || reducedMotion() ? "auto" : "smooth" });
            setTimeout(correct, NATIVE_SETTLE_MS);
          }
        }),
      );
    },
    [pages],
  );

  // Earlier sheets stay stuck under later ones. When keyboard focus lands on
  // something covered, glide to where it sits on the page.
  useEffect(() => {
    const reveal = (e: FocusEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      const sheet = el?.closest<HTMLElement>(".sheet");
      if (!el || !sheet) return;
      const page = pages.find((p) => sheets.current.get(p) === sheet);
      if (page === undefined) return;
      const after = sheets.current.get(pages[pages.indexOf(page) + 1]);
      const box = el.getBoundingClientRect();
      const coveredBelow = after !== undefined && box.bottom > after.getBoundingClientRect().top;
      if (!coveredBelow && box.top >= 0 && box.bottom <= innerHeight) return;
      const mark = marks.current.get(page);
      if (!mark) return;
      const natural = mark.getBoundingClientRect().top + scrollY + (box.top - sheet.getBoundingClientRect().top);
      const top = Math.max(mark.getBoundingClientRect().top + scrollY, natural - innerHeight * REVEAL_AT);
      if (lenis.current) lenis.current.scrollTo(top, { duration: CORRECT_S, easing: easeOutCubic, force: true });
      else scrollTo({ top });
    };
    addEventListener("focusin", reveal);
    return () => removeEventListener("focusin", reveal);
  }, [pages]);

  const setPaused = useCallback((paused: boolean) => {
    if (paused) lenis.current?.stop();
    else lenis.current?.start();
  }, []);

  // One stable callback per element, so React does not detach and reattach it on every render.
  const callbacks = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const refFor = (kind: string, store: MutableRefObject<Map<P, HTMLElement>>) => (page: P) => {
    const key = `${kind}:${page}`;
    let cb = callbacks.current.get(key);
    if (!cb) {
      cb = (el) => {
        if (el) store.current.set(page, el);
        else store.current.delete(page);
      };
      callbacks.current.set(key, cb);
    }
    return cb;
  };

  return {
    views,
    current,
    sheetRef: refFor("sheet", sheets),
    shadeRef: refFor("shade", shades),
    markRef: refFor("mark", marks),
    scrollToPage,
    setPaused,
  };
}
