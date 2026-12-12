import { useEffect, useRef, useState } from "react";

import { DIAL } from "../../lib/phone";
import { isCancel, Tk } from "../../screens/demo/chapters/kit";
import { Icon } from "../../screens/demo/chapters/parts";
import { useVoice } from "../../screens/demo/chapters/useVoice";
import "./phone.css";
import "./tour.css";

// A short video beside the phone: a farmer covers a seed bag, then claims
// when the seeds fail, on the same screen, keys and bag as the phone on this
// page, with a spoken line per scene. It starts from a play button (browsers
// only let sound play after a click), holds while the section is off screen,
// and ends on two choices: play it again, or try the real phone. The screens
// copy the verifier's menu (verifier/src/phone/menu.ts): keep them in step.
// The voice is made by ~/Projects/seedproof-sketches/phone-voice (lines.json):
// a scene must last at least as long as its line.

type View = "bag" | "lcd" | "card";
type Lcd = { text: string; input: string; busy: boolean };
type Key = { n: number; label: string; call: boolean };

interface Act {
  show: (view: View) => void;
  clear: () => void;
  hold: (ms: number) => Promise<void>;
  /** Press each digit, as it lands on the input line. */
  type: (digits: string) => Promise<void>;
  press: (label: "Call" | "Send") => Promise<void>;
  /** "Sending" for `ms`, then the menu's reply. */
  reply: (text: string, ms: number) => Promise<void>;
}

interface Scene {
  caption: string;
  /** The scene's length: its actions, then a hold to read the screen. */
  ms: number;
  run?: (a: Act) => Promise<void>;
}

const BAG_CODE = "48213907";
const MAIN = "Seedproof seed cover\n1 Cover my seed bag\n2 My covers\n3 My seeds failed\n4 Set my field\n5 How it works";
const ASK_CODE = "Type the code from inside your seed bag:";
const COVERED = "Covered: bag 1. Seeds don't sprout? Choose 3.";
const WHICH = "Which bag failed? No photo needed: satellites check your field.\n1 Bag 1 (a7c2)";
const PAID = "Paid 20 tUSD. Cash-out to mobile money: simulated in this demo.";

const KEY_MS = 200;
const PRESS_MS = 400;

const SCENES: readonly Scene[] = [
  { caption: "A farmer buys certified maize seed. Inside the bag is a code.", ms: 5200, run: async (a) => a.show("bag") },
  {
    caption: `No smartphone, no app. On any basic phone, dial\u00a0${DIAL}.`,
    ms: 7000,
    run: async (a) => {
      a.show("lcd");
      await a.hold(600);
      await a.type(DIAL);
      await a.press("Call");
      await a.reply(MAIN, 900);
    },
  },
  {
    caption: "Choose\u00a01 to cover the seed bag.",
    ms: 3800,
    run: async (a) => {
      await a.type("1");
      await a.press("Send");
      await a.reply(ASK_CODE, 700);
    },
  },
  {
    caption: "Type the code from inside the bag.",
    ms: 6600,
    run: async (a) => {
      await a.type(BAG_CODE);
      await a.press("Send");
      await a.reply(COVERED, 2200);
    },
  },
  { caption: "Covered, on Cardano. The wallet is kept for the farmer, the way mobile money is.", ms: 5200 },
  { caption: "Weeks later, the seeds did not sprout.", ms: 3400, run: async (a) => a.show("card") },
  {
    caption: "Dial again and choose\u00a03. No photo needed.",
    ms: 8000,
    run: async (a) => {
      a.clear();
      a.show("lcd");
      await a.hold(400);
      await a.type(DIAL);
      await a.press("Call");
      await a.reply(MAIN, 700);
      await a.hold(900);
      await a.type("3");
      await a.press("Send");
      await a.reply(WHICH, 900);
    },
  },
  {
    caption: "Satellites check the field. The committee agrees, and the contract pays.",
    ms: 6800,
    run: async (a) => {
      await a.type("1");
      await a.press("Send");
      await a.reply(PAID, 2800);
    },
  },
  { caption: "Paid in tUSD, on Cardano, to a phone with no wallet app.", ms: 4600 },
];

const TOTAL_S = Math.round(SCENES.reduce((sum, s) => sum + s.ms, 0) / 1000);
const EMPTY: Lcd = { text: "", input: "", busy: false };
/** Scene i's spoken line: public/voice/phone/<i + 1>.mp3. */
const lineOf = (i: number): string => String(i + 1);
const voiceUrl = (id: string): string => `${import.meta.env.BASE_URL}voice/phone/${id}.mp3`;

interface PhoneTourProps {
  /** The section is on screen: the video plays only then. */
  inView: boolean;
  /** "Test yourself": hand over to the real phone. */
  onTry: () => void;
}

export function PhoneTour({ inView, onTry }: PhoneTourProps) {
  const [take, setTake] = useState(0);
  const [scene, setScene] = useState(0);
  const [view, setView] = useState<View>("bag");
  const [lcd, setLcd] = useState<Lcd>(EMPTY);
  const [key, setKey] = useState<Key>();
  const [ended, setEnded] = useState(false);
  const [started, setStarted] = useState(false);
  const [held, setHeld] = useState(true);
  const frozen = held || !inView;
  const pausedRef = useRef(frozen || ended);
  pausedRef.current = frozen || ended;
  const tkRef = useRef<Tk>();
  const ctlRef = useRef<HTMLButtonElement>(null);
  const voice = useVoice(voiceUrl);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  // One run of the scenes per take.
  useEffect(() => {
    // Tk is only the clock here: CSS holds the drawing still (.is-paused).
    const tk = new Tk(document.createElement("div"));
    if (pausedRef.current) tk.pause();
    tkRef.current = tk;
    let presses = 0;
    const showKey = (label: string, call = false) => setKey({ n: ++presses, label, call });
    const act: Act = {
      show: setView,
      clear: () => setLcd(EMPTY),
      hold: (ms) => tk.wait(ms),
      async type(digits) {
        for (const d of digits) {
          showKey(d);
          setLcd((l) => ({ ...l, input: l.input + d }));
          await tk.wait(KEY_MS);
        }
      },
      async press(label) {
        showKey(label, true);
        await tk.wait(PRESS_MS);
      },
      async reply(text, ms) {
        setLcd((l) => ({ ...l, input: "", busy: true }));
        await tk.wait(ms);
        setLcd({ text, input: "", busy: false });
      },
    };
    const play = async () => {
      for (const [i, s] of SCENES.entries()) {
        // Held here while paused, so a scene and its line start only once playing.
        await tk.wait(1);
        setScene(i);
        voiceRef.current.say(lineOf(i), i + 1 < SCENES.length ? lineOf(i + 1) : undefined);
        const start = tk.now();
        await s.run?.(act);
        await tk.wait(s.ms - (tk.now() - start));
        voiceRef.current.done();
      }
      setEnded(true);
    };
    play().catch((e: unknown) => {
      if (!isCancel(e)) throw e;
    });
    return () => {
      tk.kill();
      voiceRef.current.stop();
    };
  }, [take]);

  useEffect(() => {
    if (frozen || ended) {
      tkRef.current?.pause();
      voiceRef.current.pause();
    } else {
      tkRef.current?.resume();
      voiceRef.current.resume();
    }
  }, [frozen, ended]);

  // The first Play is a click, so the browser lets the voice speak.
  const start = () => {
    if (!voice.on) voice.toggle();
    setStarted(true);
    setHeld(false);
    requestAnimationFrame(() => ctlRef.current?.focus());
  };

  const again = () => {
    setScene(0);
    setView("bag");
    setLcd(EMPTY);
    setKey(undefined);
    setEnded(false);
    setHeld(false);
    setTake((t) => t + 1);
    // The end buttons are gone: keep the keyboard in the video.
    requestAnimationFrame(() => ctlRef.current?.focus());
  };

  return (
    <figure className={`tour${frozen && !ended ? " is-paused" : ""}`} aria-labelledby="tour-title">
      <div className="tour__top">
        <div className="tour__segs" aria-hidden="true">
          {SCENES.map((s, i) => (
            <span key={`${take}-${i}`} className={`tour__seg${ended || i < scene ? " is-done" : i === scene ? " is-now" : ""}`}>
              <i style={i === scene ? { animationDuration: `${s.ms}ms` } : undefined} />
            </span>
          ))}
        </div>
        <p id="tour-title" className="tour__label mono">
          How it works · {TOTAL_S} s<span className="sr-only">, a silent video with captions</span>
        </p>
        {started && !ended && (
          <div className="tour__ctls">
            <button type="button" className="tour__ctl" onClick={voice.toggle} aria-pressed={voice.on} aria-label="Voice">
              <Icon name={voice.on ? "sound" : "mute"} className="tour__ic" />
            </button>
            <button
              ref={ctlRef}
              type="button"
              className="tour__ctl"
              onClick={() => setHeld((h) => !h)}
              aria-label={held ? "Play the video" : "Pause the video"}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                {held ? <path fill="currentColor" d="M3 1.5v11l9-5.5z" /> : <path fill="currentColor" d="M3 1.5h3v11H3zM8 1.5h3v11H8z" />}
              </svg>
            </button>
          </div>
        )}
      </div>

      <div className="tour__stage" aria-hidden="true">
        <div className={`tour__view${view === "bag" ? " is-on" : ""}`}>
          <div className="phone-bag">
            <div className="phone-bag__sack">
              <p className="phone-bag__brand">Seedproof</p>
              <p className="phone-bag__title">
                Certified maize seed <span className="phone-bag__weight">2 kg</span>
              </p>
              <div className="phone-bag__code">
                <p className="small">Code in the bag</p>
                <p className="phone-bag__digits mono">{BAG_CODE}</p>
              </div>
            </div>
          </div>
        </div>
        <div className={`tour__view${view === "lcd" ? " is-on" : ""}`}>
          <div className="phone-lcd">
            <div className="phone-lcd__bar">
              <span className="phone-lcd__bars">▮▮▮▯</span>
              <span>08:15</span>
            </div>
            <p className="phone-lcd__text">{lcd.busy ? <span className="phone-lcd__busy">Sending</span> : lcd.text}</p>
            <p className="phone-lcd__line">
              <span>&gt;</span>
              <span>{lcd.input}</span>
            </p>
          </div>
          <div className="tour__keyslot">
            {key && (
              <span key={key.n} className={`phone-key tour__key${key.call ? " phone-key--call" : ""}`}>
                {key.label}
              </span>
            )}
          </div>
        </div>
        <div className={`tour__view${view === "card" ? " is-on" : ""}`}>
          <p className="tour__card">Weeks later</p>
        </div>
      </div>

      <figcaption className="tour__sub" aria-live="polite">
        {started && <span key={`${take}-${scene}`}>{SCENES[scene].caption}</span>}
      </figcaption>

      {!started && (
        <button type="button" className="tour__poster" onClick={start}>
          <span className="tour__play" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 14 14">
              <path fill="currentColor" d="M3.5 1.5v11l9-5.5z" />
            </svg>
          </span>
          <span className="tour__poster-title">Watch how it works</span>
          <span className="tour__poster-note">
            {TOTAL_S} seconds, with voice<span className="tour__credit">Voice by ElevenLabs</span>
          </span>
        </button>
      )}

      {ended && (
        <div className="tour__end">
          <p className="tour__end-title" role="status">
            Your turn.
          </p>
          <p className="tour__end-note">The phone on this page works for real, on preprod.</p>
          <div className="tour__end-btns">
            <button type="button" className="btn btn--sm tour__again" onClick={again}>
              <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"
                />
              </svg>
              Play again
            </button>
            <button type="button" className="btn btn--sm tour__try" onClick={onTry}>
              Test yourself
            </button>
          </div>
        </div>
      )}
    </figure>
  );
}
