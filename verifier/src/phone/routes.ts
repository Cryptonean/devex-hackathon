import { createHash, timingSafeEqual } from "node:crypto";

import type { HttpBindings } from "@hono/node-server";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { clientIp } from "../app.js";
import { ipNetwork, RateLimit } from "../ratelimit.js";
import type { Phone } from "./service.js";
import { normalizePhone, userId } from "./wallets.js";

// The phone channels over HTTP:
//   POST /api/phone/ussd  JSON { sessionId, phone, text } -> { reply }, for the in-app simulator
//   POST /api/phone/at    Africa's Talking USSD callback (?key=AT_CALLBACK_KEY):
//                         form fields sessionId, phoneNumber, text; answered in text/plain
//   GET  /api/phone/bag   a demo seed bag code for the simulator's card

export type PhoneRouteDeps = {
  phone: Phone;
  /** PHONE_SALT: the key phone numbers are hashed with. */
  salt: string;
  /** AT_CALLBACK_KEY: the Africa's Talking callback URL must end in ?key=<it>. Blank turns the callback off. */
  atKey: string;
  now: () => number;
};

type Env = { Bindings: Partial<HttpBindings> };

/** The simulator waits for chain work this long; a phone gateway much less. */
const SIMULATOR_WAIT_MS = 60_000;
const AT_WAIT_MS = 8_000;
const MAX_TEXT = 300;

const sha256 = (text: string): Buffer => createHash("sha256").update(text).digest();
const sameKey = (given: string | undefined, key: string): boolean => given !== undefined && timingSafeEqual(sha256(given), sha256(key));

const fail = (c: Context, status: 400 | 403 | 413 | 429 | 503, error: string) => c.json({ error }, status);
const small = bodyLimit({ maxSize: 4096, onError: (c) => fail(c, 413, "The request is too large") });
const validText = (text: unknown): text is string => typeof text === "string" && text.length <= MAX_TEXT;

export function mountPhone(app: Hono<Env>, d: PhoneRouteDeps): void {
  const perIp = new RateLimit({ max: 120, windowMs: 10 * 60_000 });
  // Africa's Talking calls from a few addresses for every farmer.
  const perGateway = new RateLimit({ max: 1200, windowMs: 10 * 60_000 });
  // The client's network (an IPv6 /64, an IPv4 address): the key of these limits and of the new-phone limit.
  const ipOf = (c: Context<Env>) => ipNetwork(clientIp(c.env?.incoming?.socket?.remoteAddress, c.req.header("X-Forwarded-For")));
  const limited = (limit: RateLimit) => async (c: Context<Env>, next: () => Promise<void>) => {
    if (!limit.allow(ipOf(c), d.now())) return fail(c, 429, "Too many requests from your network: wait a minute and try again");
    await next();
  };

  app.post("/api/phone/ussd", limited(perIp), small, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { phone?: unknown; text?: unknown } | null;
    const phone = normalizePhone(body?.phone);
    if (!phone) return fail(c, 400, "Send a phone number of 6 to 15 digits");
    if (!validText(body?.text)) return fail(c, 400, `Send the menu text, at most ${MAX_TEXT} characters`);
    // The simulator's number is typed, not proven: it gets its own wallets, apart from real phones.
    const reply = await d.phone.answer(userId(d.salt, "sim", phone), body.text, { waitMs: SIMULATOR_WAIT_MS, origin: ipOf(c) });
    return c.json({ reply });
  });

  app.post("/api/phone/at", limited(perGateway), small, async (c) => {
    // Anyone can post any phone number here: only the gateway, which knows the key, may.
    if (!d.atKey || !sameKey(c.req.query("key"), d.atKey)) return fail(c, 403, "Wrong callback key");
    const form = await c.req.parseBody().catch(() => null);
    const phone = normalizePhone(form?.phoneNumber);
    const text = form?.text ?? "";
    if (!phone || !validText(text)) return c.text("END Sorry, this request could not be read.", 400);
    const reply = await d.phone.answer(userId(d.salt, "tel", phone), text, { waitMs: AT_WAIT_MS, origin: "at" });
    return c.text(reply);
  });

  app.get("/api/phone/bag", limited(perIp), (c) => {
    const bag = d.phone.showBag();
    return bag ? c.json(bag) : fail(c, 503, "No demo seed bag is ready yet: try again in a minute");
  });
}
