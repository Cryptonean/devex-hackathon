import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bagKey, type CodeTree, verifyProof } from "devex-hackathon-off-chain";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BagPool } from "./bags.js";
import { PhoneError } from "./menu.js";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempPath = () => {
  const dir = mkdtempSync(join(tmpdir(), "phone-bags-"));
  dirs.push(dir);
  return join(dir, "phone-bags.json");
};

function pool(over: { register?: (t: CodeTree) => Promise<{ batchName: string; sellBy: number }>; path?: string; now?: () => number } = {}) {
  const trees: CodeTree[] = [];
  const register = vi.fn(
    over.register ??
      (async (t: CodeTree) => {
        trees.push(t);
        return { batchName: `${String(trees.length).padStart(2, "0")}${"ab".repeat(31)}`, sellBy: NOW + 7 * DAY };
      }),
  );
  const log = vi.fn();
  const bags = new BagPool({ path: over.path ?? tempPath(), register, now: over.now ?? (() => NOW), log, batchSize: 4, low: 2 });
  return { bags, register, trees, log };
}

describe("BagPool", () => {
  it("registers a batch when low, with codes whose proofs check against the tree", async () => {
    const { bags, register, trees } = pool();
    await bags.topUp();
    expect(register).toHaveBeenCalledTimes(1);
    const free = bags.free();
    expect(free).toHaveLength(4);
    expect(new Set(free.map((b) => b.code)).size).toBe(4);
    for (const b of free) {
      expect(b.code).toMatch(/^\d{8}$/);
      expect(verifyProof(trees[0].root, await bagKey(b.bagCode), b.index, b.proof)).toBe(true);
    }
    await bags.topUp();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("never runs two registrations at once", async () => {
    const { bags, register } = pool();
    await Promise.all([bags.topUp(), bags.topUp()]);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("hands each visitor a different code while there are enough", async () => {
    const { bags } = pool();
    await bags.topUp();
    const a = bags.show();
    const b = bags.show();
    expect(a && b).toBeTruthy();
    expect(a!.code).not.toBe(b!.code);
    expect(a).toMatchObject({ bag: expect.any(Number), batch: expect.stringMatching(/^[0-9a-f]{8}$/) });
  });

  it("takes a code once, refuses unknown codes, and gives a code back after a failed activation", async () => {
    const { bags } = pool();
    await bags.topUp();
    const code = bags.show()!.code;
    expect(bags.take(code).code).toBe(code);
    expect(() => bags.take(code)).toThrow(PhoneError);
    expect(() => bags.take(code)).toThrow(/already used/);
    expect(() => bags.take("99999999")).toThrow(/not in our list/);
    bags.release(code);
    expect(bags.take(code).code).toBe(code);
  });

  it("tops up after codes run low, and keeps the pool on disk", async () => {
    const path = tempPath();
    const { bags, register } = pool({ path });
    await bags.topUp();
    for (let i = 0; i < 3; i++) bags.take(bags.show()!.code);
    await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(bags.free()).toHaveLength(5));
    const again = pool({ path });
    expect(again.bags.free()).toHaveLength(5);
  });

  it("does not offer bags of a batch past its sell-by date", async () => {
    let now = NOW;
    const { bags } = pool({ now: () => now });
    await bags.topUp();
    const code = bags.show()!.code;
    now = NOW + 7 * DAY;
    expect(bags.free()).toHaveLength(0);
    expect(() => bags.take(code)).toThrow(/sell-by/);
  });

  it("waits after a failed registration before trying again, and logs it", async () => {
    let now = NOW;
    const { bags, register, log } = pool({ register: async () => Promise.reject(new Error("no tUSD")), now: () => now });
    await expect(bags.topUp()).rejects.toThrow("no tUSD");
    expect(bags.show()).toBeNull();
    expect(register).toHaveBeenCalledTimes(1);
    now += 5 * 60_000;
    expect(bags.show()).toBeNull();
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("no tUSD")));
    expect(register).toHaveBeenCalledTimes(2);
  });
});
