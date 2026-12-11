import type { PhotoCheck } from "./decide.js";
import { fetchWithin, messageOf, TimeoutError } from "./http.js";
import { photoHash } from "./verdict.js";

// The photo check: a vision model on OpenRouter says whether the photo shows a
// planted field where seed failed to sprout. Sample photos have a stored
// result (keyed by blake2b-256 of their bytes), so the demo never depends on
// the model's mood. Any failure skips the check and says why.

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
// Gemini Flash took about 15 s on preprod tests; a claim must answer within 25 s.
export const PHOTO_TIMEOUT_MS = 20_000;

const PROMPT = `You check crop-failure claims for a seed insurance scheme.
Look at the photo. Does it show a planted field where the seed failed to sprout
(bare or patchy soil in planted rows, few or no seedlings), or a field where
the seed sprouted well? Answer with JSON only, no other text:
{"status":"failed"|"sprouted"|"unclear","confidence":<0 to 1>,"note":"<one short sentence on what you see>"}`;

const STATUSES = new Set(["failed", "sprouted", "unclear"]);

const skipped = (note: string): PhotoCheck => ({ status: "skipped", confidence: 0, note });

/** The model's answer as a PhotoCheck, or null when it is not one. */
export function parseVerdict(content: string): PhotoCheck | null {
  const json = content.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const v = JSON.parse(json) as { status?: unknown; confidence?: unknown; note?: unknown };
    if (typeof v.status !== "string" || !STATUSES.has(v.status)) return null;
    if (typeof v.confidence !== "number" || !(v.confidence >= 0 && v.confidence <= 1)) return null;
    const note = typeof v.note === "string" ? v.note.slice(0, 300) : "";
    return { status: v.status as PhotoCheck["status"], confidence: v.confidence, note };
  } catch {
    return null;
  }
}

export async function checkPhoto(
  photo: Uint8Array,
  opts: {
    apiKey?: string;
    model: string;
    samples: Record<string, PhotoCheck>;
    mime?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<PhotoCheck> {
  const sample = opts.samples[photoHash(photo)];
  if (sample) return sample;
  if (!opts.apiKey) return skipped("The photo check is not set up on this server");

  const image = `data:${opts.mime ?? "image/jpeg"};base64,${Buffer.from(photo).toString("base64")}`;
  try {
    const res = await fetchWithin(
      opts.fetch ?? fetch,
      OPENROUTER_URL,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: PROMPT },
                { type: "image_url", image_url: { url: image } },
              ],
            },
          ],
          response_format: { type: "json_object" },
          temperature: 0,
        }),
      },
      opts.timeoutMs ?? PHOTO_TIMEOUT_MS,
    );
    if (!res.ok) return skipped(`The photo service answered with an error (${res.status})`);
    const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    const verdict = typeof content === "string" ? parseVerdict(content) : null;
    return verdict ?? skipped("The photo service gave an answer that could not be read");
  } catch (e) {
    if (e instanceof TimeoutError) return skipped(`The photo service took too long to answer (${messageOf(e)})`);
    return skipped(`The photo service could not be reached: ${messageOf(e)}`);
  }
}
