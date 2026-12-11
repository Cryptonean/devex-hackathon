import type { HttpBindings } from "@hono/node-server";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

import { mountPhone } from "./routes.js";
import type { Phone } from "./service.js";
import { userId } from "./wallets.js";

const SALT = "s".repeat(32);
const NOW = 1_800_000_000_000;

function setup(over: { atKey?: string; showBag?: Phone["showBag"] } = {}) {
  const phone: Phone = {
    answer: vi.fn(async (_user: string, text: string) => (text === "" ? "CON Seedproof seed cover" : "END Bye")),
    setField: vi.fn(async () => undefined),
    attachPhoto: vi.fn(),
    showBag: over.showBag ?? (() => ({ code: "12345678", bag: 3, batch: "5f3a5f3a" })),
  };
  const app = new Hono<{ Bindings: Partial<HttpBindings> }>();
  mountPhone(app, { phone, salt: SALT, atKey: over.atKey ?? "", now: () => NOW });
  return { app, phone };
}

const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const form = (fields: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(fields) });

describe("mountPhone", () => {
  it("answers the simulator with the menu, keyed by the hashed phone number", async () => {
    const { app, phone } = setup();
    const res = await app.request("/api/phone/ussd", json({ sessionId: "s1", phone: "+256 772 123456", text: "" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: "CON Seedproof seed cover" });
    // Typed numbers are not proven: they never share a wallet with a real phone.
    expect(phone.answer).toHaveBeenCalledWith(userId(SALT, "sim", "+256772123456"), "", expect.objectContaining({ origin: "unknown" }));
  });

  it("counts an IPv6 client by its /64, so one home cannot pose as many networks", async () => {
    const { app, phone } = setup();
    const local = { incoming: { socket: { remoteAddress: "127.0.0.1" } } } as never;
    for (const ip of ["2001:db8:1:2::a", "2001:db8:1:2:ffff::b"]) {
      const req = { ...json({ phone: "+256772123456", text: "" }), headers: { "Content-Type": "application/json", "X-Forwarded-For": ip } };
      await app.request("/api/phone/ussd", req, local);
    }
    const origins = vi.mocked(phone.answer).mock.calls.map((c) => c[2].origin);
    expect(origins).toEqual(["2001:db8:1:2::/64", "2001:db8:1:2::/64"]);
  });

  it("refuses a bad phone number or text", async () => {
    const { app, phone } = setup();
    expect((await app.request("/api/phone/ussd", json({ phone: "abc", text: "" }))).status).toBe(400);
    expect((await app.request("/api/phone/ussd", json({ phone: "+256772123456", text: 5 }))).status).toBe(400);
    expect((await app.request("/api/phone/ussd", json({ phone: "+256772123456", text: "1".repeat(301) }))).status).toBe(400);
    expect((await app.request("/api/phone/ussd", { method: "POST", body: "not json" })).status).toBe(400);
    expect(phone.answer).not.toHaveBeenCalled();
  });

  it("answers Africa's Talking in plain text", async () => {
    const { app, phone } = setup({ atKey: "k3y" });
    const res = await app.request(
      "/api/phone/at?key=k3y",
      form({ sessionId: "ATUid_1", phoneNumber: "+254711000111", serviceCode: "*384*7#", text: "1*2" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^text\/plain/);
    expect(await res.text()).toBe("END Bye");
    expect(phone.answer).toHaveBeenCalledWith(userId(SALT, "tel", "+254711000111"), "1*2", { waitMs: 8_000, origin: "at" });
  });

  it("takes Africa's Talking callbacks only with the key, and none when no key is set", async () => {
    const fields = { sessionId: "s", phoneNumber: "+254711000111", text: "" };
    const { app } = setup({ atKey: "k3y" });
    expect((await app.request("/api/phone/at", form(fields))).status).toBe(403);
    expect((await app.request("/api/phone/at?key=wrong", form(fields))).status).toBe(403);
    expect((await app.request("/api/phone/at?key=k3y", form(fields))).status).toBe(200);
    const off = setup();
    expect((await off.app.request("/api/phone/at?key=", form(fields))).status).toBe(403);
    expect(off.phone.answer).not.toHaveBeenCalled();
  });

  it("shows a demo seed bag, or says none is ready", async () => {
    const { app } = setup();
    const res = await app.request("/api/phone/bag");
    expect(await res.json()).toEqual({ code: "12345678", bag: 3, batch: "5f3a5f3a" });
    const empty = setup({ showBag: () => null });
    expect((await empty.app.request("/api/phone/bag")).status).toBe(503);
  });

  it("limits requests per network", async () => {
    const { app } = setup();
    const hit = () => app.request("/api/phone/bag");
    for (let i = 0; i < 120; i++) await hit();
    expect((await hit()).status).toBe(429);
  });
});
