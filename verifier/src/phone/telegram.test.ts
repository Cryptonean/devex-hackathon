import { describe, expect, it, vi } from "vitest";

import { MAIN } from "./menu.js";
import type { Phone } from "./service.js";
import { telegramBot, type TelegramMessage } from "./telegram.js";
import { userId } from "./wallets.js";

const SALT = "s".repeat(32);
const TOKEN = "123:TEST";
const API = `https://api.telegram.org/bot${TOKEN}`;
const USER = userId(SALT, "tg", "42");

function setup(updates: unknown[] = []) {
  const sent: { url: string; body: Record<string, unknown> | undefined }[] = [];
  const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    sent.push({ url: u, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined });
    if (u.startsWith(`${API}/getUpdates`)) return Response.json({ ok: true, result: updates.splice(0) });
    if (u.startsWith(`${API}/getFile`)) return Response.json({ ok: true, result: { file_path: "photos/f.jpg", file_size: 3 } });
    if (u === `https://api.telegram.org/file/bot${TOKEN}/photos/f.jpg`) return new Response(new Uint8Array([1, 2, 3]));
    return Response.json({ ok: true, result: {} });
  });
  const phone: Phone = {
    answer: vi.fn(async (_user: string, text: string) => {
      if (text === "") return MAIN;
      if (text === "1") return "CON Type the code from inside your seed bag:";
      return `END Got ${text}`;
    }),
    setField: vi.fn(async () => undefined),
    attachPhoto: vi.fn(),
    showBag: () => null,
  };
  const log = vi.fn();
  const bot = telegramBot({ token: TOKEN, salt: SALT, phone, fetch: fetchFake as typeof fetch, log });
  const replies = () => sent.filter((s) => s.url === `${API}/sendMessage`).map((s) => s.body!);
  return { bot, phone, sent, replies, log };
}

const msg = (over: Partial<TelegramMessage>): TelegramMessage => ({ chat: { id: 7, type: "private" }, from: { id: 42 }, ...over });

describe("telegramBot", () => {
  it("shows the menu with a button per option", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ text: "/start" }));
    expect(phone.answer).toHaveBeenCalledWith(USER, "", expect.objectContaining({ origin: "telegram" }));
    const [reply] = replies();
    expect(reply.chat_id).toBe(7);
    expect(reply.text).toBe(MAIN.slice(4));
    expect(reply.reply_markup).toMatchObject({ keyboard: [[{ text: "1 Activate cover" }], [{ text: "2 My covers" }], [{ text: "3 Report failed seeds" }], [{ text: "4 Set field location" }], [{ text: "5 Help" }]] });
  });

  it("keeps the session's inputs until the menu ends", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ text: "1 Activate cover" }));
    expect(replies()[0].reply_markup).toEqual({ remove_keyboard: true });
    await bot.handle(msg({ text: "1234 5678" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "1*1234 5678", expect.anything());
    expect(replies()[1].text).toBe("Got 1*1234 5678");
    expect(replies()[1].reply_markup).toMatchObject({ keyboard: [[{ text: "Menu" }], [{ text: "Share my field location", request_location: true }]] });
    await bot.handle(msg({ text: "2" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "2", expect.anything());
  });

  it("shows the menu for free text outside a session, and keeps * out of the inputs", async () => {
    const { bot, phone } = setup();
    await bot.handle(msg({ text: "hello" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "", expect.anything());
    await bot.handle(msg({ text: "1" }));
    await bot.handle(msg({ text: "12*34" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "1*12 34", expect.anything());
  });

  it("sets the field from a shared location", async () => {
    const { bot, phone } = setup();
    await bot.handle(msg({ location: { latitude: 0.344961234, longitude: 32.711539 } }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "4*2*0.34496,32.71154", expect.anything());
  });

  it("keeps a photo for the next claim", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ photo: [{ file_id: "small", file_size: 1 }, { file_id: "big", file_size: 3 }] }));
    expect(phone.attachPhoto).toHaveBeenCalledWith(USER, { bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" });
    expect(replies()[0].text).toMatch(/Photo saved/);
  });

  it("ignores group chats", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ chat: { id: 9, type: "group" }, text: "/start" }));
    expect(phone.answer).not.toHaveBeenCalled();
    expect(replies()).toHaveLength(0);
  });

  it("polls for updates, answers each user's messages in order, and moves the offset on", async () => {
    const updates = [
      { update_id: 10, message: msg({ text: "1" }) },
      { update_id: 11, message: msg({ text: "55555555" }) },
    ];
    const { bot, phone, sent } = setup(updates);
    expect(await bot.poll(0)).toBe(12);
    expect(sent[0].url).toMatch(/getUpdates\?timeout=\d+&offset=0/);
    await vi.waitFor(() => expect(phone.answer).toHaveBeenLastCalledWith(USER, "1*55555555", expect.anything()));
    expect(await bot.poll(12)).toBe(12);
  });

  it("never logs the token", async () => {
    const { bot, log } = setup();
    const failing = telegramBot({
      token: TOKEN,
      salt: SALT,
      phone: { answer: async () => MAIN, setField: async () => undefined, attachPhoto: () => undefined, showBag: () => null },
      fetch: (async () => Response.json({ ok: false, description: "Unauthorized" }, { status: 401 })) as typeof fetch,
      log,
    });
    await expect(failing.poll(0)).rejects.toThrow(/Unauthorized/);
    await failing.handle(msg({ text: "/start" }));
    expect(log.mock.calls.flat().join(" ")).not.toContain(TOKEN);
    void bot;
  });
});
