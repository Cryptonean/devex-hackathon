// The small toolkit every chapter animates with. A beat's animation is plain
// async code over the stage's DOM: it waits, moves things and counts numbers
// through one Tk, so the player can pause it, finish it at once, or stop it.

/** Thrown out of a beat that was stopped (the viewer left or picked another chapter). */
export const CANCEL: unique symbol = Symbol("cancel");

export const isCancel = (e: unknown): boolean => e === CANCEL;

export type FlyOptions = {
  /** How many things fly, one after another. */
  n?: number;
  /** Ms between two of them. */
  gap?: number;
  /** Ms each one is in the air. */
  ms?: number;
  /** The flying thing's class: "cx-coin", "cx-coin cx-coin--rain", "cx-sig", "cx-spark". */
  cls?: string;
  /** How high the arc goes, in em of the stage. */
  lift?: number;
  /** Called as each one lands (0, 1, ...). */
  onLand?: (i: number) => void;
};

export class Tk {
  /** Finish every animation at once: a stale beat, or reduced motion. */
  fast: boolean;
  dead = false;
  private paused = false;
  private pausedAt = 0;
  private lost = 0;
  private wakers = new Set<() => void>();
  private held: Animation[] = [];

  constructor(
    /** The stage: things fly inside it, and pausing pauses its animations. */
    readonly stage: HTMLElement,
    fast = false,
  ) {
    this.fast = fast;
  }

  /** Ms on this beat's clock: it stops while paused. */
  now(): number {
    return (this.paused ? this.pausedAt : performance.now()) - this.lost;
  }

  /** Throw CANCEL if this beat was stopped. */
  check(): void {
    if (this.dead) throw CANCEL;
  }

  /** Wait `ms` of beat time (no time at all when fast). Throws CANCEL when stopped. */
  async wait(ms: number): Promise<void> {
    this.check();
    if (this.fast || ms <= 0) return;
    const end = this.now() + ms;
    while (this.now() < end || this.paused) {
      await new Promise<void>((wake) => {
        const left = this.paused ? Infinity : end - this.now();
        const timer = Number.isFinite(left) ? setTimeout(done, left) : undefined;
        this.wakers.add(done);
        const self = this;
        function done() {
          clearTimeout(timer);
          self.wakers.delete(done);
          wake();
        }
      });
      this.check();
    }
  }

  pause(): void {
    if (this.paused || this.dead) return;
    this.paused = true;
    this.pausedAt = performance.now();
    // Only what is moving now: play() on a finished animation would start it over.
    this.held = this.stage.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
    for (const a of this.held) a.pause();
    this.wake();
  }

  resume(): void {
    if (!this.paused || this.dead) return;
    this.lost += performance.now() - this.pausedAt;
    this.paused = false;
    for (const a of this.held) a.play();
    this.held = [];
    this.wake();
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Stop for good: every wait throws CANCEL. */
  kill(): void {
    this.dead = true;
    this.wake();
  }

  private wake() {
    for (const w of [...this.wakers]) w();
  }

  /** Count a number in `el` from `from` to `to`, easing out. Returns at once; the count runs by itself. */
  count(el: Element, from: number, to: number, ms = 500, decimals = 0, suffix = ""): void {
    const show = (v: number) => (el.textContent = fmtNumber(v, decimals) + suffix);
    if (this.fast) return void show(to);
    const t0 = this.now();
    const step = () => {
      if (this.dead) return;
      const p = Math.min(1, (this.now() - t0) / ms);
      show(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Type `text` into `el` one character at a time. */
  async type(el: Element, text: string, msPerChar = 60): Promise<void> {
    if (this.fast) return void (el.textContent = text);
    for (let i = 1; i <= text.length; i++) {
      el.textContent = text.slice(0, i);
      await this.wait(msPerChar);
    }
  }

  /** A short spring on `el` (it needs the class's keyframes: .cx-bump). */
  bump(el: Element): void {
    if (this.fast) return;
    el.classList.remove("cx-bump");
    void (el as HTMLElement).offsetWidth;
    el.classList.add("cx-bump");
  }

  /**
   * Things fly from one element to another along a low arc, one after
   * another, inside the stage. Resolves when the last one has landed.
   */
  async fly(from: Element, to: Element, { n = 1, gap = 130, ms = 620, cls = "cx-coin", lift = 3, onLand }: FlyOptions = {}): Promise<void> {
    const em = parseFloat(getComputedStyle(this.stage).fontSize) || 10;
    const one = async (i: number) => {
      await this.wait(i * gap);
      if (!this.fast) {
        const a = centre(this.stage, from);
        const b = centre(this.stage, to);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const el = document.createElement("span");
        el.className = cls;
        el.setAttribute("aria-hidden", "true");
        el.style.left = `${a.x}px`;
        el.style.top = `${a.y}px`;
        this.stage.appendChild(el);
        const at = (x: number, y: number, s: number) => `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${s})`;
        const anim = el.animate(
          [
            { transform: at(0, 0, 0.5), opacity: 0, easing: "cubic-bezier(.3,0,.6,1)" },
            { transform: at(dx * 0.5, dy * 0.5 - lift * em, 1), opacity: 1, offset: 0.5, easing: "cubic-bezier(.4,0,.7,1)" },
            { transform: at(dx, dy, 0.8), opacity: 1 },
          ],
          { duration: ms, fill: "forwards" },
        );
        if (this.paused) {
          anim.pause();
          this.held.push(anim); // resume() plays it, or it would never land
        }
        await anim.finished.catch(() => undefined);
        el.remove();
      }
      this.check();
      onLand?.(i);
    };
    await Promise.all(Array.from({ length: n }, (_, i) => one(i)));
  }
}

export function fmtNumber(v: number, decimals = 0): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** An element's centre in the stage's own coordinates (px). */
function centre(stage: Element, el: Element): { x: number; y: number } {
  const s = stage.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2 - s.left, y: r.top + r.height / 2 - s.top };
}

/** Every element of the stage with a data-r name, by name: the beats' handles. */
export function refsOf(stage: HTMLElement): Record<string, HTMLElement> {
  const r: Record<string, HTMLElement> = {};
  stage.querySelectorAll<HTMLElement>("[data-r]").forEach((el) => {
    r[el.dataset.r!] = el;
  });
  return r;
}
