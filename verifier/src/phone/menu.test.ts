import { describe, expect, it, vi } from "vitest";

import { DEMO_FARM } from "../location.js";
import { DEMO_DATA, fmtTusd, Jobs, MAIN, type MenuActions, PhoneError, type PhoneCover, runMenu, SCREEN_MAX, txLink } from "./menu.js";

const CASH_OUT = "Cash-out to mobile money: simulated in this demo.";

const NOW = Date.parse("2026-12-12T10:00:00Z");
const TX = "ab".repeat(32);
const COVER: PhoneCover = {
  batchName: "5f3a".repeat(8),
  index: 3,
  opensAt: NOW - 60_000,
  closesAt: Date.parse("2026-12-19T10:42:00Z"),
  upfront: 20_000_000n,
};

function actions(over: Partial<MenuActions> = {}): MenuActions {
  return {
    activate: vi.fn(async () => ({ txHash: TX, index: 3 })),
    covers: vi.fn(async () => [COVER]),
    claim: vi.fn(async () => ({ paid: true as const, amount: 20_000_000n, txHash: TX, demo: false })),
    setField: vi.fn(async () => undefined),
    usesDemoField: vi.fn(() => false),
    ...over,
  };
}

const ask = (text: string, a: MenuActions = actions(), jobs = new Jobs(), waitMs = 5_000) =>
  runMenu({ user: "u1", text, now: NOW }, a, { jobs, waitMs });

describe("runMenu", () => {
  it("shows the main menu on the first screen", async () => {
    expect(await ask("")).toBe(MAIN);
    expect(MAIN.startsWith("CON ")).toBe(true);
    expect(MAIN.length).toBeLessThanOrEqual(160);
  });

  it("asks for the bag code, then activates with it and links the tx", async () => {
    const a = actions();
    expect(await ask("1", a)).toMatch(/^CON .*code/);
    const reply = await ask("1*1234 5678", a);
    expect(a.activate).toHaveBeenCalledWith("u1", "12345678");
    expect(reply).toBe(`END Covered: bag 4. Seeds don't sprout? Choose 3. Tx ${txLink(TX)}`);
    expect(reply.length).toBeLessThanOrEqual(160);
  });

  it("names the rain cover issued with the activation, on one screen", async () => {
    const reply = await ask("1*12345678", actions({ activate: vi.fn(async () => ({ txHash: TX, index: 7, rain: 5_000_000n })) }));
    expect(reply).toBe(`END Covered: bag 8 + rain cover 5 tUSD. Seeds don't sprout? Choose 3. Tx ${txLink(TX)}`);
    expect(reply.length).toBeLessThanOrEqual(SCREEN_MAX);
  });

  it("refuses a code that is not digits without touching the chain", async () => {
    const a = actions();
    expect(await ask("1*hello", a)).toMatch(/^END .*8 digits/);
    expect(a.activate).not.toHaveBeenCalled();
  });

  it("shows a plain error from an action, and hides other errors", async () => {
    const plain = actions({ activate: async () => Promise.reject(new PhoneError("That code was already used.")) });
    expect(await ask("1*12345678", plain)).toBe("END That code was already used.");
    const log = vi.fn();
    const odd = actions({ activate: async () => Promise.reject(new Error("UTxO balance insufficient at 0x9")) });
    const reply = await runMenu({ user: "u1", text: "1*12345678", now: NOW }, odd, { jobs: new Jobs(), waitMs: 5_000, log });
    expect(reply).toMatch(/^END Sorry/);
    expect(reply).not.toMatch(/UTxO/);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("UTxO balance insufficient"));
  });

  it("lists covers with their claim times", async () => {
    const later = { ...COVER, index: 0, opensAt: Date.parse("2026-12-13T08:05:00Z") };
    const reply = await ask("2", actions({ covers: async () => [COVER, later] }));
    expect(reply).toBe("END Your covers (UTC):\n1 Bag 4 (5f3a): claim by 19 Dec 10:42\n2 Bag 1 (5f3a): opens 13 Dec 08:05");
    const over = await ask("2", actions({ covers: async () => [{ ...COVER, closesAt: NOW }] }));
    expect(over).toContain("Bag 4 (5f3a): claim time over");
    expect(await ask("2", actions({ covers: async () => [] }))).toMatch(/^END No cover yet/);
  });

  it("keeps the cover list short", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...COVER, index: i }));
    const reply = await ask("2", actions({ covers: async () => many }));
    expect(reply.length).toBeLessThanOrEqual(160);
    expect(reply).toMatch(/\+3 more/);
  });

  it("asks which bag failed, then pays and says the cash-out is simulated", async () => {
    const a = actions();
    const pick = await ask("3", a);
    expect(pick).toMatch(/^CON Which bag failed\?/);
    expect(pick).toContain("\n1 Bag 4 (5f3a)");
    expect(pick).toContain("satellites check your field");
    expect(pick).not.toContain(DEMO_DATA);
    const reply = await ask("3*1", a);
    expect(a.claim).toHaveBeenCalledWith("u1", COVER);
    expect(reply).toBe(`END Paid 20 tUSD. ${CASH_OUT} Tx ${txLink(TX)}`);
    expect(reply.length).toBeLessThanOrEqual(SCREEN_MAX);
  });

  it("says when the demo field's stored season stands in for the farmer's field", async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ ...COVER, index: i }));
    const a = actions({ covers: async () => five, usesDemoField: vi.fn(() => true) });
    const pick = await ask("3", a);
    expect(pick).toMatch(/^CON Which bag failed\?/);
    expect(pick).toContain(DEMO_DATA);
    expect(pick).not.toContain("satellites check your field");
    expect(pick.length).toBeLessThanOrEqual(160);
    expect(a.usesDemoField).toHaveBeenCalledWith("u1");

    const paid = actions({ claim: async () => ({ paid: true as const, amount: 20_000_000n, txHash: TX, demo: true }) });
    const reply = await ask("3*1", paid);
    expect(reply).toBe(`END Paid 20 tUSD. ${DEMO_DATA} ${CASH_OUT} Tx ${txLink(TX)}`);
    // The plain words come first, so a gateway that cuts the screen loses only the link's tail.
    expect(reply.slice(0, SCREEN_MAX)).toContain(`${DEMO_DATA} ${CASH_OUT}`);

    const held = actions({ claim: async () => ({ paid: false as const, approvals: 1, rejects: 0, quorum: 2, demo: true }) });
    const notPaid = await ask("3*1", held);
    expect(notPaid).toContain(DEMO_DATA);
    expect(notPaid.length).toBeLessThanOrEqual(160);
  });

  it("says how many checks agreed when a claim is not paid, or that one disagreed", async () => {
    const a = actions({ claim: async () => ({ paid: false as const, approvals: 1, rejects: 0, quorum: 2, demo: false }) });
    expect(await ask("3*1", a)).toMatch(/^END Not paid yet: 1 of 2 checks agree/);
    const vetoed = actions({ claim: async () => ({ paid: false as const, approvals: 2, rejects: 1, quorum: 2, demo: false }) });
    expect(await ask("3*1", vetoed)).toMatch(/^END Not paid yet: 1 check disagrees\. A person will review it/);
  });

  it("does not claim before the claim window opens or after it closes", async () => {
    const early = actions({ covers: async () => [{ ...COVER, opensAt: NOW + 120_000 }] });
    expect(await ask("3*1", early)).toMatch(/^END Claims for bag 4 open 12 Dec 10:02 UTC/);
    expect(early.claim).not.toHaveBeenCalled();
    const over = actions({ covers: async () => [{ ...COVER, closesAt: NOW - 1 }] });
    expect(await ask("3*1", over)).toMatch(/^END The claim time for bag 4 is over/);
  });

  it("refuses a bag number that is not in the list", async () => {
    expect(await ask("3*7")).toMatch(/^END Sorry, that is not an option/);
  });

  it("sets the field to the demo farm or to typed coordinates", async () => {
    const a = actions();
    expect(await ask("4", a)).toMatch(/^CON Field location/);
    expect(await ask("4*1", a)).toMatch(/^END Field set: demo farm/);
    expect(a.setField).toHaveBeenLastCalledWith("u1", { lat: DEMO_FARM.lat, lon: DEMO_FARM.lon });
    expect(await ask("4*2", a)).toMatch(/^CON Type your field as lat,lon/);
    expect(await ask("4*2*-1.28333, 36.81667", a)).toBe(
      "END Field set: -1.28333, 36.81667. It goes on chain with your next activation.",
    );
    expect(a.setField).toHaveBeenLastCalledWith("u1", { lat: -1.28333, lon: 36.81667 });
    expect(await ask("4*2*91,10", a)).toMatch(/^END That is not lat,lon/);
  });

  it("shows help and refuses unknown options", async () => {
    const help = await ask("5");
    expect(help).toMatch(/^END /);
    expect(help.length).toBeLessThanOrEqual(160);
    expect(await ask("9")).toMatch(/^END Sorry, that is not an option/);
    expect(await ask("1*12345678*1")).toMatch(/^END Sorry, that is not an option/);
  });

  it("answers late work later, under 2 My covers", async () => {
    let finish!: () => void;
    const a = actions({
      activate: () => new Promise((r) => (finish = () => r({ txHash: TX, index: 3 }))),
    });
    const jobs = new Jobs();
    expect(await ask("1*12345678", a, jobs, 10)).toMatch(/^END Working on it/);
    expect(await ask("1*12345678", a, jobs, 10)).toMatch(/^END Still working/);
    finish();
    await vi.waitFor(() => expect(jobs.busy("u1")).toBe(false));
    expect(await ask("2", a, jobs)).toMatch(/^END Covered: bag 4/);
    expect(await ask("2", a, jobs)).toMatch(/^END Your covers/);
  });
});

describe("fmtTusd", () => {
  it("drops trailing zeros", () => {
    expect(fmtTusd(20_000_000n)).toBe("20");
    expect(fmtTusd(12_500_000n)).toBe("12.5");
    expect(fmtTusd(1n)).toBe("0.000001");
  });
});
