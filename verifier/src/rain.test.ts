import { describe, expect, it, vi } from "vitest";

import { checkRain, dailyRain, windowBefore } from "./rain.js";

const WINDOW = { from: "2026-04-07", to: "2026-04-10" };
let lat = 0;
// A fresh location per test, so the in-memory cache never answers.
const at = () => ({ lat: (lat += 0.01), lon: 32.75 });

type Answer = (number | null)[] | "down";

/** Open-Meteo and NASA POWER fakes; POWER marks a missing day -999. */
function archives(openMeteo: Answer, power: Answer) {
  const fetch = vi.fn(async (url: string) => {
    const isPower = url.startsWith("https://power.larc.nasa.gov/");
    const days = isPower ? power : openMeteo;
    if (days === "down") return new Response("oops", { status: 500 });
    if (!isPower) return new Response(JSON.stringify({ daily: { precipitation_sum: days } }));
    const values = Object.fromEntries(days.map((d, i) => [`2026040${7 + i}`, d ?? -999]));
    return new Response(JSON.stringify({ properties: { parameter: { PRECTOTCORR: values } } }));
  });
  return fetch as unknown as typeof globalThis.fetch & typeof fetch;
}

describe("checkRain", () => {
  it("is adequate only when both sources say so, and shows the lower total", async () => {
    const fetch = archives([10.1, null, 5.3, 6], [12, 9, 1, 2]);
    const r = await checkRain(at(), WINDOW, { minMm: 20, fetch });
    expect(r).toMatchObject({ status: "adequate", mm: 21.4 });
    expect(r.note).toContain("Open-Meteo 21.4 mm, NASA POWER 24 mm");
    const urls = fetch.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.startsWith("https://archive-api.open-meteo.com/v1/archive?") && u.includes("start_date=2026-04-07"))).toBe(true);
    expect(urls.some((u) => u.includes("parameters=PRECTOTCORR") && u.includes("start=20260407") && u.includes("time-standard=UTC"))).toBe(true);

    const disagree = await checkRain(at(), WINDOW, { minMm: 20, fetch: archives([10, 10, 10, 10], [1, 2, 1, null]) });
    expect(disagree).toMatchObject({ status: "low", mm: 4 });
  });

  it("uses the other source when one is down, unknown when both are", async () => {
    expect(await checkRain(at(), WINDOW, { minMm: 20, fetch: archives("down", [1, 2, 3, -1]) })).toMatchObject({ status: "low", mm: 6 });
    expect(await checkRain(at(), WINDOW, { minMm: 20, fetch: archives([30, 0, 0, 0], "down") })).toMatchObject({ status: "adequate", mm: 30 });
    expect((await checkRain(at(), WINDOW, { minMm: 20, fetch: archives("down", "down") })).status).toBe("unknown");
    expect((await checkRain(at(), WINDOW, { minMm: 20, fetch: archives([null, null], [null]) })).status).toBe("unknown");
    const hangs = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    expect((await checkRain(at(), WINDOW, { minMm: 20, fetch: hangs, timeoutMs: 20 })).status).toBe("unknown");
  });

  it("caches complete answers by source, location and window", async () => {
    const where = at();
    const fetch = archives([30, 1, 1, 1], [20, 1, 1, null]);
    await checkRain(where, WINDOW, { minMm: 20, fetch });
    const again = await dailyRain(where, WINDOW, { fetch });
    // Open-Meteo was complete and is cached; POWER had a gap and is asked again.
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(again.map((s) => s.days)).toEqual([[30, 1, 1, 1], [20, 1, 1, null]]);
  });

  it("takes the 14 days before the claim", () => {
    expect(windowBefore(Date.parse("2026-12-11T10:00:00Z"))).toEqual({ from: "2026-11-27", to: "2026-12-10" });
  });
});
