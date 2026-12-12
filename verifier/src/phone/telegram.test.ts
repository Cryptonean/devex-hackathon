import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { DEMO_FARM } from "../location.js";
import { geohashEncode } from "../weather.js";
import { ASK_CODE, MAIN, txLink } from "./menu.js";
import type { Phone } from "./service.js";
import { forChat, type PaidRainCover, rainPaidNotifier, rainPaidText, telegramBot, TelegramChats, type TelegramMessage } from "./telegram.js";
import { userId } from "./wallets.js";

const SALT = "s".repeat(32);
const TOKEN = "123:TEST";
const API = `https://api.telegram.org/bot${TOKEN}`;
const USER = userId(SALT, "tg", "42");
const MENU = {
  keyboard: [[{ text: "🌱 Cover my seed bag" }], [{ text: "📋 My covers" }, { text: "💸 My seeds failed" }], [{ text: "📍 Share my field", request_location: true }]],
  resize_keyboard: true,
  is_persistent: true,
};
const buttons = (...texts: string[]) => ({ keyboard: texts.map((text) => [{ text }]), resize_keyboard: true, one_time_keyboard: true });

function setup(updates: unknown[] = [], bag: ReturnType<Phone["showBag"]> = null) {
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
      if (text === "1") return ASK_CODE;
      if (text === "2") return "END Your covers (UTC):\n1 Bag 1 (5f3a): claim by 19 Dec 10:42\n2 Bag 2 (5f3a): claim time over";
      if (text === "3") return "CON Which bag failed? No photo needed.\n1 Bag 1 (5f3a)\n2 Bag 2 (5f3a)";
      return `END Got ${text}`;
    }),
    setField: vi.fn(async () => undefined),
    attachPhoto: vi.fn(),
    showBag: () => bag,
    demoFieldIfNone: vi.fn(async () => undefined),
  };
  const log = vi.fn();
  const bot = telegramBot({ token: TOKEN, salt: SALT, phone, fetch: fetchFake as typeof fetch, log });
  const replies = () => sent.filter((s) => s.url === `${API}/sendMessage`).map((s) => s.body!);
  return { bot, phone, sent, replies, log };
}

const msg = (over: Partial<TelegramMessage>): TelegramMessage => ({ chat: { id: 7, type: "private" }, from: { id: 42 }, ...over });

describe("telegramBot", () => {
  it("welcomes with the main buttons in words, for /start and /help", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ text: "/start" }));
    expect(phone.answer).toHaveBeenCalledWith(USER, "", expect.objectContaining({ origin: "telegram", telegramChat: 7 }));
    const [reply] = replies();
    expect(reply.chat_id).toBe(7);
    expect(reply.text).toMatch(/^Seedproof: crop cover inside your seed bag\./);
    expect(reply.text).not.toMatch(/\d /);
    expect(reply.reply_markup).toEqual(MENU);
    await bot.handle(msg({ text: "/help" }));
    expect(replies()[1].text).toBe(reply.text);
  });

  it("keeps the session's inputs until the menu ends", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ text: "🌱 Cover my seed bag" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "1", expect.anything());
    expect(replies()[0].reply_markup).toEqual(buttons("🎁 Use a demo bag"));
    await bot.handle(msg({ text: "1234 5678" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "1*1234 5678", expect.anything());
    expect(replies()[1].text).toBe("Got 1*1234 5678");
    expect(replies()[1].reply_markup).toEqual(MENU);
    await bot.handle(msg({ text: "2" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "2", expect.anything());
  });

  it("shows options as buttons in words, picks one by its label, and a main button starts afresh", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ text: "💸 My seeds failed" }));
    expect(replies()[0]).toMatchObject({ text: "Which bag failed? No photo needed.", reply_markup: buttons("Bag 1 (5f3a)", "Bag 2 (5f3a)") });
    await bot.handle(msg({ text: "Bag 2 (5f3a)" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "3*2", expect.anything());
    await bot.handle(msg({ text: "🌱 Cover my seed bag" }));
    await bot.handle(msg({ text: "📋 My covers" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "2", expect.anything());
    // A list to read, not to pick from.
    expect(replies().at(-1)!.text).toBe("Your covers (UTC):\n• Bag 1 (5f3a): claim by 19 Dec 10:42\n• Bag 2 (5f3a): claim time over");
    // Where Telegram cannot send a location, the field button arrives as text.
    await bot.handle(msg({ text: "📍 Share my field" }));
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "4", expect.anything());
  });

  it("covers a demo bag in one tap, on the demo farm unless a field is set", async () => {
    const { bot, phone } = setup([], { code: "12345678", bag: 3, batch: "5f3a5f3a" });
    await bot.handle(msg({ text: "🎁 Use a demo bag" }));
    expect(phone.demoFieldIfNone).toHaveBeenCalledWith(USER);
    expect(phone.answer).toHaveBeenLastCalledWith(USER, "1*12345678", expect.anything());
  });

  it("says when no demo bag is ready", async () => {
    const { bot, phone, replies } = setup();
    await bot.handle(msg({ text: "🎁 Use a demo bag" }));
    expect(phone.answer).not.toHaveBeenCalled();
    expect(replies()[0]).toMatchObject({ text: "No demo bag is ready yet. Try again in a minute.", reply_markup: MENU });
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

  it("sends a notice with the menu buttons", async () => {
    const { bot, replies } = setup();
    await bot.notify(7, "Rain cover paid");
    expect(replies()).toEqual([expect.objectContaining({ chat_id: 7, text: "Rain cover paid", reply_markup: expect.objectContaining({ keyboard: expect.any(Array) }) })]);
  });

  it("never logs the token", async () => {
    const { bot, log } = setup();
    const failing = telegramBot({
      token: TOKEN,
      salt: SALT,
      phone: { answer: async () => MAIN, setField: async () => undefined, attachPhoto: () => undefined, showBag: () => null, demoFieldIfNone: async () => undefined },
      fetch: (async () => Response.json({ ok: false, description: "Unauthorized" }, { status: 401 })) as typeof fetch,
      log,
    });
    await expect(failing.poll(0)).rejects.toThrow(/Unauthorized/);
    await failing.handle(msg({ text: "/start" }));
    await rainPaidNotifier({ chats: { chatOf: () => 7 }, notify: failing.notify, demoArea: DEMO_AREA, log: failing.log })([PAID], PAY_TX);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/rain payout notice not sent \(Telegram sendMessage failed: Unauthorized\)/));
    expect(log.mock.calls.flat().join(" ")).not.toContain(TOKEN);
    void bot;
  });
});

describe("forChat", () => {
  it("turns the keypad's words into button words", () => {
    expect(forChat("Covered: bag 3. Seeds don't sprout? Choose 3. Tx x")).toBe("Covered: bag 3. Seeds don't sprout? Tap 💸 My seeds failed. Tx x");
    expect(forChat("Sent, but not confirmed yet. Choose 2 in a few minutes to check.")).toBe("Sent, but not confirmed yet. Tap 📋 My covers in a few minutes to check.");
    expect(forChat("Working on it. Dial again in a minute and choose 2 for the result.")).toBe("Working on it. In a minute, tap 📋 My covers for the result.");
    expect(forChat("That is not lat,lon. Dial again and choose 4.")).toBe("That is not lat,lon. Tap 📍 Share my field.");
    expect(forChat("That is not a bag code: it has 8 digits. Dial *384*7# to try again.")).toBe("That is not a bag code: it has 8 digits. Tap a button below to try again.");
  });
});

const DEMO_AREA = geohashEncode(DEMO_FARM);
const PAY_TX = "ef".repeat(32);
const FARMER = "0a".repeat(28);
/** A real field's 14-day rain cover, as its datum says. */
const PAID: PaidRainCover = { farmer: FARMER, payout: 5_000_000n, threshold: 200, area: "kzf0t", windowStart: 0, windowEnd: 14 * 86_400_000 };

describe("TelegramChats", () => {
  it("keeps each farmer's chat in a file only the server's user can read", () => {
    const dir = mkdtempSync(join(tmpdir(), "chats-"));
    try {
      const path = join(dir, "telegram-chats.json");
      new TelegramChats(path).record(FARMER, 7);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const again = new TelegramChats(path);
      expect(again.chatOf(FARMER)).toBe(7);
      expect(again.chatOf("0b".repeat(28))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("rainPaidNotifier", () => {
  it("sends one message per paid policy of a known Telegram farmer, with its own amount and threshold", async () => {
    const notify = vi.fn(async () => undefined);
    const chats = { chatOf: (farmer: string) => (farmer === FARMER ? 7 : undefined) };
    const other = { ...PAID, farmer: "0b".repeat(28) };
    await rainPaidNotifier({ chats, notify, demoArea: DEMO_AREA, log: vi.fn() })([{ ...PAID, payout: 12_500_000n, threshold: 155 }, other], PAY_TX);
    expect(notify.mock.calls).toEqual([
      [
        7,
        `Rain cover paid: 12.5 tUSD sent to your Seedproof wallet automatically, because rain in your area was under 15.5 mm. Tx ${txLink(PAY_TX)}`,
      ],
    ]);
  });

  it("says when the demo farm's stored dry spell answered", () => {
    const demo = { ...PAID, area: DEMO_AREA, windowStart: 0, windowEnd: 120_000 };
    expect(rainPaidText(demo, PAY_TX, DEMO_AREA)).toBe(
      "Rain cover paid: 5 tUSD sent to your Seedproof wallet automatically, because rain in your area was under 20 mm. " +
        `Demo field: stored past dry spell. Tx https://preprod.cardanoscan.io/transaction/${PAY_TX}`,
    );
    // A real field in the same area, over 14 days, was read for real.
    expect(rainPaidText({ ...PAID, area: DEMO_AREA }, PAY_TX, DEMO_AREA)).not.toContain("Demo field");
  });

  it("logs a failed send and goes on with the next one", async () => {
    const notify = vi.fn().mockRejectedValueOnce(new Error("Telegram sendMessage failed: chat not found")).mockResolvedValue(undefined);
    const log = vi.fn();
    const second = { ...PAID, farmer: "0b".repeat(28) };
    const notifier = rainPaidNotifier({ chats: { chatOf: () => 7 }, notify, demoArea: DEMO_AREA, log });
    await expect(notifier([PAID, second], PAY_TX)).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith("Telegram: rain payout notice not sent (Telegram sendMessage failed: chat not found)");
  });
});
