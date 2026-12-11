import { messageOf } from "../http.js";
import { RateLimit } from "../ratelimit.js";
import { usesDemoSpell } from "../weather.js";
import { JsonFile } from "./jsonfile.js";
import { fmtTusd, txLink } from "./menu.js";
import type { Phone } from "./service.js";
import { userId } from "./wallets.js";

// The Telegram bot (@SeedProof_bot): the same phone menu in a chat. It long
// polls getUpdates with plain fetch, so it needs no public URL. A chat has no
// USSD session, so the bot keeps the inputs of the current menu session per
// user and joins them with "*" the way a gateway would; menu choices are
// keyboard buttons. A shared location sets the field pin, and a photo is kept
// for the user's next claim. Users are known by an HMAC of their Telegram id.

export const BOT_LINK = "https://t.me/SeedProof_bot";
const API = "https://api.telegram.org";
const POLL_S = 30;
const RETRY_MS = 5_000;
/** A chat can wait for the whole claim, committee and payout included. */
const WAIT_MS = 5 * 60_000;
const MAX_PHOTO = 5 * 1024 * 1024;
/** A call to Telegram gives up after this long (getUpdates: on top of its long poll). */
const CALL_TIMEOUT_MS = 15_000;
const MAX_INPUT = 200;

type Button = { text: string; request_location?: boolean };
type Keyboard = { keyboard: Button[][]; resize_keyboard: true; one_time_keyboard?: true } | { remove_keyboard: true };

const MENU_KEYBOARD: Keyboard = {
  keyboard: [[{ text: "Menu" }], [{ text: "Share my field location", request_location: true }]],
  resize_keyboard: true,
};

export type TelegramMessage = {
  chat: { id: number; type: string };
  from?: { id: number };
  text?: string;
  location?: { latitude: number; longitude: number };
  photo?: { file_id: string; file_size?: number }[];
};
type Update = { update_id: number; message?: TelegramMessage };

export type TelegramDeps = {
  /** TELEGRAM_BOT_TOKEN, read from the environment by the caller. Never logged. */
  token: string;
  salt: string;
  phone: Phone;
  fetch: typeof fetch;
  log: (message: string) => void;
};

/** One bot: `handle` answers a message, `poll` reads one batch of updates. */
export function telegramBot(d: TelegramDeps) {
  const bot = `${API}/bot${d.token}`;
  /** The inputs of each user's open menu session. */
  const sessions = new Map<string, string[]>();
  /** Each user's messages are answered one after the other, in order. */
  const queues = new Map<string, Promise<void>>();
  const photos = new RateLimit({ max: 10, windowMs: 3_600_000 });
  // An error can quote a request URL, which holds the token.
  const log = (message: string) => d.log(message.split(d.token).join("<token>"));

  async function call<T>(method: string, body?: unknown, signal?: AbortSignal, query = "", waitMs = 0): Promise<T> {
    const timeout = AbortSignal.timeout(waitMs + CALL_TIMEOUT_MS);
    const res = await d.fetch(`${bot}/${method}${query}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const reply = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!reply.ok) throw new Error(`Telegram ${method} failed: ${reply.description ?? `status ${res.status}`}`);
    return reply.result as T;
  }

  const send = (chatId: number, text: string, keyboard: Keyboard) =>
    call("sendMessage", { chat_id: chatId, text, reply_markup: keyboard, link_preview_options: { is_disabled: true } });

  /** Run the menu on the session's inputs `steps` and send its reply. */
  async function menu(user: string, chatId: number, steps: string[]): Promise<void> {
    // Forget the session while the menu works, so a message sent meanwhile starts afresh.
    sessions.delete(user);
    const reply = await d.phone.answer(user, steps.join("*"), { waitMs: WAIT_MS, origin: "telegram", telegramChat: chatId });
    const body = reply.slice(4);
    if (!reply.startsWith("CON ")) return void (await send(chatId, body, MENU_KEYBOARD));
    sessions.set(user, steps);
    const options = body.split("\n").filter((line) => /^\d+ /.test(line));
    const keyboard: Keyboard = options.length
      ? { keyboard: options.map((text) => [{ text }]), resize_keyboard: true, one_time_keyboard: true }
      : { remove_keyboard: true };
    await send(chatId, body, keyboard);
  }

  async function keepPhoto(user: string, chatId: number, sizes: NonNullable<TelegramMessage["photo"]>): Promise<void> {
    if (!photos.allow(user, Date.now())) return void (await send(chatId, "Too many photos: try again later.", MENU_KEYBOARD));
    const largest = sizes.filter((p) => (p.file_size ?? 0) <= MAX_PHOTO).at(-1);
    if (!largest) return void (await send(chatId, "That photo is too large: the limit is 5 MB.", MENU_KEYBOARD));
    const file = await call<{ file_path?: string; file_size?: number }>("getFile", undefined, undefined, `?file_id=${encodeURIComponent(largest.file_id)}`);
    if (!file.file_path || (file.file_size ?? 0) > MAX_PHOTO) throw new Error("Telegram gave no usable photo file");
    const res = await d.fetch(`${API}/file/bot${d.token}/${file.file_path}`, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Telegram photo download failed: status ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_PHOTO) throw new Error("Telegram sent a photo over 5 MB");
    d.phone.attachPhoto(user, { bytes, mime: "image/jpeg" });
    await send(chatId, "Photo saved. It goes with your next report of failed seeds: choose 3.", MENU_KEYBOARD);
  }

  async function handle(m: TelegramMessage): Promise<void> {
    if (m.chat.type !== "private" || !m.from) return;
    try {
      const user = userId(d.salt, "tg", String(m.from.id));
      if (m.location) {
        // The same as typing it under "4 Set field location".
        const { latitude, longitude } = m.location;
        return await menu(user, m.chat.id, ["4", "2", `${latitude.toFixed(5)},${longitude.toFixed(5)}`]);
      }
      if (m.photo?.length) return await keepPhoto(user, m.chat.id, m.photo);
      const text = (m.text ?? "").trim().slice(0, MAX_INPUT);
      if (/^(\/start|\/menu|menu)$/i.test(text) || text === "") return await menu(user, m.chat.id, []);
      // A button's text is its number and a label in words ("2 My covers"): the menu wants the number.
      const input = (/^(\d+) [A-Za-z]/.exec(text)?.[1] ?? text).replace(/\*/g, " ");
      const session = sessions.get(user);
      // Free text outside a session is not a menu choice: show the menu.
      if (!session && !/^\d+$/.test(input)) return await menu(user, m.chat.id, []);
      await menu(user, m.chat.id, [...(session ?? []), input]);
    } catch (e) {
      log(`Telegram: ${messageOf(e)}`);
      await send(m.chat.id, "Sorry, something went wrong. Try again in a few minutes.", MENU_KEYBOARD).catch(() => undefined);
    }
  }

  /** Answer `m` after the same user's earlier messages. */
  function enqueue(m: TelegramMessage): Promise<void> {
    const key = String(m.from?.id ?? m.chat.id);
    const next = (queues.get(key) ?? Promise.resolve()).then(() => handle(m)).catch((e: unknown) => log(`Telegram: ${messageOf(e)}`));
    queues.set(key, next);
    void next.finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
    return next;
  }

  /** Read one batch of updates after `offset` and start answering them; resolves to the next offset. */
  async function poll(offset: number, signal?: AbortSignal): Promise<number> {
    const query = `?timeout=${POLL_S}&offset=${offset}&allowed_updates=%5B%22message%22%5D`;
    const updates = await call<Update[]>("getUpdates", undefined, signal, query, POLL_S * 1000);
    let next = offset;
    for (const u of updates) {
      next = Math.max(next, u.update_id + 1);
      if (u.message) void enqueue(u.message);
    }
    return next;
  }

  /** A message the farmer did not ask for, e.g. a rain cover payout. */
  const notify = async (chatId: number, text: string): Promise<void> => void (await send(chatId, text, MENU_KEYBOARD));

  return { handle, poll, log, notify };
}

/** Farmer payment key hash -> Telegram chat id, recorded when a Telegram user activates a cover. */
export class TelegramChats {
  private chats: Readonly<Record<string, number>>;
  private readonly file: JsonFile<Record<string, number>>;

  constructor(path: string) {
    this.file = new JsonFile(path);
    this.chats = this.file.read({});
  }

  record(farmer: string, chatId: number): void {
    if (this.chats[farmer] === chatId) return;
    const next = { ...this.chats, [farmer]: chatId };
    this.file.write(next);
    this.chats = next;
  }

  chatOf(farmer: string): number | undefined {
    return this.chats[farmer];
  }
}

/** A rain cover the keeper paid, as its datum says. */
export type PaidRainCover = { farmer: string; payout: bigint; threshold: number; area: string; windowStart: number; windowEnd: number };

export function rainPaidText(p: PaidRainCover, txHash: string, demoArea: string): string {
  const demo = usesDemoSpell(p, demoArea) ? " Demo field: stored past dry spell." : "";
  return (
    `Rain cover paid: ${fmtTusd(p.payout)} tUSD sent to your Seedproof wallet automatically, ` +
    `because rain in your area was under ${p.threshold / 10} mm.${demo} Tx ${txLink(txHash)}`
  );
}

/** The keeper's onPaid: one Telegram message per paid rain cover whose farmer is known here. Never rejects. */
export function rainPaidNotifier(d: {
  chats: Pick<TelegramChats, "chatOf">;
  notify: (chatId: number, text: string) => Promise<void>;
  /** The demo farm's geohash-5 area. */
  demoArea: string;
  log: (message: string) => void;
}): (paid: PaidRainCover[], txHash: string) => Promise<void> {
  return async (paid, txHash) => {
    for (const p of paid) {
      const chat = d.chats.chatOf(p.farmer);
      if (chat === undefined) continue;
      try {
        await d.notify(chat, rainPaidText(p, txHash, d.demoArea));
      } catch (e) {
        d.log(`Telegram: rain payout notice not sent (${messageOf(e)})`);
      }
    }
  };
}

/** Run the bot until `stop` is called; `notify` sends a message on its own. Call only when TELEGRAM_BOT_TOKEN is set. */
export function startTelegram(d: TelegramDeps): { stop: () => void; notify: (chatId: number, text: string) => Promise<void>; log: (message: string) => void } {
  const bot = telegramBot(d);
  const abort = new AbortController();
  void (async () => {
    let offset = 0;
    while (!abort.signal.aborted) {
      try {
        offset = await bot.poll(offset, abort.signal);
      } catch (e) {
        if (abort.signal.aborted) return;
        bot.log(`Telegram: ${messageOf(e)}; retrying in ${RETRY_MS / 1000} s`);
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    }
  })();
  d.log(`Telegram bot running (${BOT_LINK})`);
  return { stop: () => abort.abort(), notify: bot.notify, log: bot.log };
}
