import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { normalizePhone, PHONE_ACCOUNT_BASE, PhoneWallets, userId } from "./wallets.js";

const SALT = "s".repeat(32);
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempPath = () => {
  const dir = mkdtempSync(join(tmpdir(), "phone-wallets-"));
  dirs.push(dir);
  return join(dir, "phone-wallets.json");
};

describe("userId", () => {
  it("is a keyed hash: stable, different per salt and per channel", () => {
    const a = userId(SALT, "tel", "+256772123456");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(userId(SALT, "tel", "+256772123456")).toBe(a);
    expect(userId("t".repeat(32), "tel", "+256772123456")).not.toBe(a);
    expect(userId(SALT, "tg", "+256772123456")).not.toBe(a);
    expect(userId(SALT, "sim", "+256772123456")).not.toBe(a);
  });

  it("refuses a short salt", () => {
    expect(() => userId("short", "tel", "+256772123456")).toThrow(/PHONE_SALT/);
  });
});

describe("normalizePhone", () => {
  it("keeps a leading + and the digits", () => {
    expect(normalizePhone("+256 772-123 456")).toBe("+256772123456");
    expect(normalizePhone("0772123456")).toBe("0772123456");
    expect(normalizePhone("call me")).toBeNull();
    expect(normalizePhone("12")).toBeNull();
    expect(normalizePhone(42)).toBeNull();
  });
});

describe("PhoneWallets", () => {
  it("gives each user the next account and funds it once", async () => {
    const fund = vi.fn(async (account: number) => `tx${account}`);
    const wallets = new PhoneWallets({ path: tempPath(), fund });
    expect(wallets.has("u1")).toBe(false);
    expect(wallets.open("u1").account).toBe(PHONE_ACCOUNT_BASE);
    expect(wallets.open("u1").account).toBe(PHONE_ACCOUNT_BASE);
    expect(wallets.open("u2").account).toBe(PHONE_ACCOUNT_BASE + 1);
    await vi.waitFor(() => expect(wallets.get("u1")?.fundTx).toBe(`tx${PHONE_ACCOUNT_BASE}`));
    expect(fund).toHaveBeenCalledTimes(2);
    wallets.open("u1");
    expect(fund).toHaveBeenCalledTimes(2);
  });

  it("retries funding that failed, but not at once", async () => {
    const log = vi.fn();
    let now = 0;
    const fund = vi.fn().mockRejectedValueOnce(new Error("tap busy")).mockResolvedValue("tx1");
    const wallets = new PhoneWallets({ path: tempPath(), fund, log, now: () => now });
    wallets.open("u1");
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("tap busy")));
    wallets.open("u1");
    expect(fund).toHaveBeenCalledTimes(1);
    now += 5 * 60_000;
    wallets.open("u1");
    await vi.waitFor(() => expect(wallets.get("u1")?.fundTx).toBe("tx1"));
    expect(fund).toHaveBeenCalledTimes(2);
  });

  it("does not hand out an account it could not save", () => {
    const dir = mkdtempSync(join(tmpdir(), "phone-wallets-"));
    dirs.push(dir);
    // A file where the folder should be: every write fails.
    writeFileSync(join(dir, "blocker"), "");
    const fund = vi.fn(async () => "tx");
    const wallets = new PhoneWallets({ path: join(dir, "blocker", "w.json"), fund });
    expect(() => wallets.open("u1")).toThrow();
    expect(wallets.has("u1")).toBe(false);
    expect(fund).not.toHaveBeenCalled();
  });

  it("saves only hashed ids, and reads them back", async () => {
    const path = tempPath();
    const id = userId(SALT, "tel", "+256772123456");
    const wallets = new PhoneWallets({ path, fund: async () => "tx" });
    wallets.open(id);
    await wallets.setField(id, { lat: 0.5, lon: 32.5 });
    const saved = readFileSync(path, "utf8");
    expect(saved).not.toContain("256772123456");
    const again = new PhoneWallets({ path, fund: async () => "tx" });
    expect(again.get(id)).toMatchObject({ account: PHONE_ACCOUNT_BASE, field: { lat: 0.5, lon: 32.5 } });
    expect(again.open("u9").account).toBe(PHONE_ACCOUNT_BASE + 1);
  });
});
