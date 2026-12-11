// Assess sample photos once with the live photo check and store the results
// in samples/samples.json, keyed by blake2b-256 of the photo bytes. The
// verifier then answers for these photos without calling the model, so the
// demo path is always approved.
//
// Run from verifier/ (OPENROUTER_API_KEY in .env.local or the environment):
//   npx tsx scripts/make-samples.ts samples/field-1.jpg samples/field-2.jpg
//
// Only photos the model judges "failed" are stored: a sample must lead to an
// approved claim.

import { readFileSync, writeFileSync } from "node:fs";

import { config } from "dotenv";

import type { PhotoCheck } from "../src/decide.js";
import { checkPhoto } from "../src/photo.js";
import { photoHash } from "../src/verdict.js";

const SAMPLES = "samples/samples.json";
const DEFAULT_MODEL = "google/gemini-3.8-flash";

config({ path: ".env.local", override: false, quiet: true });

const files = process.argv.slice(2);
const apiKey = process.env.OPENROUTER_API_KEY ?? "";
if (files.length === 0 || !apiKey) {
  process.stderr.write("Usage: npx tsx scripts/make-samples.ts <image>... (needs OPENROUTER_API_KEY)\n");
  process.exit(1);
}

const samples = JSON.parse(readFileSync(SAMPLES, "utf8")) as Record<string, PhotoCheck>;
let stored = 0;
for (const file of files) {
  const photo = new Uint8Array(readFileSync(file));
  const mime = file.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
  const result = await checkPhoto(photo, {
    apiKey,
    model: process.env.PHOTO_MODEL || DEFAULT_MODEL,
    samples: {},
    mime,
  });
  const hash = photoHash(photo);
  process.stdout.write(`${file} ${hash} ${result.status} ${result.confidence} ${result.note}\n`);
  if (result.status !== "failed") {
    process.stdout.write("  not stored: a sample must be judged \"failed\"\n");
    continue;
  }
  samples[hash] = result;
  stored += 1;
}
writeFileSync(SAMPLES, `${JSON.stringify(samples, null, 2)}\n`);
process.stdout.write(`Stored ${stored} of ${files.length} in ${SAMPLES}\n`);
