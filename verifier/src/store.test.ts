import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { type ClaimRecord, ClaimStore } from "./store.js";

const dirs: string[] = [];
function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "claims-"));
  dirs.push(dir);
  return join(dir, "nested", "claims.json");
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const record = (id: string, batchName: string, index: number): ClaimRecord => ({
  id,
  batchName,
  index,
  farmer: "11".repeat(28),
  evidence: "cd".repeat(32),
  decision: { decision: "manual_review", reasons: ["a.", "b.", "c."] },
  createdAt: 1,
  photoCheck: { status: "skipped", confidence: 0, note: "" },
  rainCheck: { status: "unknown", mm: null, note: "" },
});

describe("ClaimStore", () => {
  it("persists and reloads", async () => {
    const path = tempPath();
    const store = new ClaimStore(path);
    await store.add(record("1", "aa", 0));
    await store.update("1", { verdict: "ff", validUntil: 9 });
    const again = new ClaimStore(path);
    expect(again.list()).toHaveLength(1);
    expect(again.get("1")).toMatchObject({ verdict: "ff", validUntil: 9 });
    expect(again.get("2")).toBeUndefined();
  });

  it("counts claims per batch", async () => {
    const store = new ClaimStore(tempPath());
    await Promise.all([
      store.add(record("1", "aa", 0)),
      store.add(record("2", "aa", 1)),
      store.add(record("3", "bb", 0)),
      // A second claim on the same bag does not count twice.
      store.add(record("4", "aa", 1)),
    ]);
    expect(store.countBatch("aa")).toBe(2);
    expect(store.countBatch("aa", 1)).toBe(2);
    expect(store.countBatch("aa", 5)).toBe(3);
    expect(store.countBatch("cc")).toBe(0);
    expect(new ClaimStore(store.path).list()).toHaveLength(4);
  });
});
