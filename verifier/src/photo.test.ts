import { describe, expect, it, vi } from "vitest";

import type { PhotoCheck } from "./decide.js";
import { checkPhoto } from "./photo.js";
import { photoHash } from "./verdict.js";

const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const OPTS = { apiKey: "test-key", model: "google/gemini-3.8-flash", samples: {} };

const reply = (content: string): typeof fetch =>
  vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }))) as unknown as typeof fetch;

describe("checkPhoto", () => {
  it("returns the stored result for a sample photo", async () => {
    const stored: PhotoCheck = { status: "failed", confidence: 0.95, note: "Empty rows" };
    const fetch = vi.fn() as unknown as typeof globalThis.fetch;
    const result = await checkPhoto(PHOTO, { ...OPTS, samples: { [photoHash(PHOTO)]: stored }, fetch });
    expect(result).toEqual(stored);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("skips without an API key", async () => {
    const fetch = vi.fn() as unknown as typeof globalThis.fetch;
    const result = await checkPhoto(PHOTO, { ...OPTS, apiKey: "", fetch });
    expect(result.status).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("parses the model's JSON", async () => {
    const fetch = reply('```json\n{"status":"failed","confidence":0.82,"note":"Rows of bare soil"}\n```');
    expect(await checkPhoto(PHOTO, { ...OPTS, fetch })).toEqual({
      status: "failed",
      confidence: 0.82,
      note: "Rows of bare soil",
    });
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.model).toBe(OPTS.model);
    expect(JSON.stringify(body)).toContain("data:image/jpeg;base64,");
  });

  it("times out a slow photo check", async () => {
    const fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof globalThis.fetch;
    const result = await checkPhoto(PHOTO, { ...OPTS, fetch, timeoutMs: 50 });
    expect(result.status).toBe("skipped");
    expect(result.note).toMatch(/too long/);
  });

  it("skips on malformed JSON", async () => {
    for (const content of ["not json", '{"status":"maybe","confidence":2}']) {
      expect((await checkPhoto(PHOTO, { ...OPTS, fetch: reply(content) })).status).toBe("skipped");
    }
    const down = vi.fn(async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    expect((await checkPhoto(PHOTO, { ...OPTS, fetch: down })).status).toBe("skipped");
  });
});
