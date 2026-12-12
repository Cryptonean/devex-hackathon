import { useEffect, useState } from "react";

import type { Punch } from "../../../components/tag/Tag";
import type { Committee, Vote } from "../../../lib/committee";
import { shortHash } from "../../../lib/format";

// The scenes' small pure pieces, kept apart from the drawing so they can be tested.

/** Every pixel index 0..n-1 once, in a scattered order that is the same on every run. */
export function revealOrder(n: number, seed = 7): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** How many pixels of n are revealed `elapsed` ms into a reveal lasting `duration` ms. */
export const revealedCount = (elapsed: number, duration: number, n: number): number =>
  Math.max(0, Math.min(n, Math.floor((elapsed / duration) * n)));

const DAY = 86_400_000;

/** From the planting to a scene's date: "8 weeks later", "10 days later". */
export function timeAfter(plantedAt: number, date: string): string | undefined {
  const t = Date.parse(date);
  if (Number.isNaN(t)) return undefined;
  const days = Math.round((t - plantedAt) / DAY);
  if (days < 0) return undefined;
  if (days < 14) return `${days} day${days === 1 ? "" : "s"} later`;
  return `${Math.round(days / 7)} weeks later`;
}

/**
 * The tag's three holes, by member number: a member shown and signed punches
 * its hole; one not shown yet, or any while the claim is still running, waits.
 */
export function punchesFor(
  committee: Committee | undefined,
  votes: Vote[],
  shown: number,
  running: boolean,
): [Punch, Punch, Punch] {
  const out: [Punch, Punch, Punch] = running ? ["wait", "wait", "wait"] : ["off", "off", "off"];
  if (!committee) return out;
  const signed = new Set(votes.map((v) => v.member));
  committee.members.forEach((m, i) => {
    if (m.member < 0 || m.member > 2) return;
    out[m.member] = i >= shown ? "wait" : signed.has(m.member) ? "on" : "off";
  });
  return out;
}

export type PaySplit = { now: bigint; vesting: bigint; locked: bigint; otherBags?: bigint };

/** The payout splits into now and vesting; the rest of the deposit stays locked for the other bags. */
export function paySplit(payout: bigint, upfront: bigint, deposit: bigint): PaySplit {
  const now = upfront < payout ? upfront : payout;
  const locked = deposit > payout ? deposit - payout : 0n;
  const bags = payout > 0n && deposit % payout === 0n ? deposit / payout : undefined;
  return { now, vesting: payout - now, locked, otherBags: bags !== undefined && bags > 1n ? bags - 1n : undefined };
}

/**
 * A bar `span` long split into parts in proportion to `values`, each at
 * least `min` long so a small part stays visible: [start, length] per part.
 */
export function barSegments(values: bigint[], span: number, min: number): [number, number][] {
  const total = values.reduce((a, v) => a + v, 0n);
  if (total <= 0n) return values.map((_, i) => [(i * span) / values.length, span / values.length]);
  const raw = values.map((v) => Math.max(min, (Number(v) / Number(total)) * span));
  const scale = span / raw.reduce((a, v) => a + v, 0);
  let at = 0;
  return raw.map((r) => {
    const seg: [number, number] = [at, r * scale];
    at += r * scale;
    return seg;
  });
}

/** Long hex (a script hash) in a line, shortened: "f762c8…e148b5". */
export const shortHexes = (line: string): string => line.replace(/\b[0-9a-f]{20,}\b/gi, (h) => shortHash(h, 6));

/** The bag's place in its batch from the tag's rows ("1 of 8"), if they say. */
export const bagOf = (rows: [string, string][]): string | undefined => rows.find(([k]) => /^bag$/i.test(k))?.[1];

const REDUCE = "(prefers-reduced-motion: reduce)";

/** Whether the reader asked for less motion; follows the setting live. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === "function" && matchMedia(REDUCE).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia(REDUCE);
    const on = () => setReduced(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}
