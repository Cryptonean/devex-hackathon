import type { KeyboardEvent } from "react";

import { DIAL, splitLinks } from "../../lib/phone";
import "./phone.css";

// A basic bar phone: a pale green screen with the USSD text, a keypad, and
// green (call / send) and red (end) keys. It only draws; Phone.tsx runs the
// session. The screen's input line takes typing too: Enter calls or sends,
// Escape ends.

const KEYS: [string, string][] = [
  ["1", ""],
  ["2", "ABC"],
  ["3", "DEF"],
  ["4", "GHI"],
  ["5", "JKL"],
  ["6", "MNO"],
  ["7", "PQRS"],
  ["8", "TUV"],
  ["9", "WXYZ"],
  ["*", ""],
  ["0", "+"],
  ["#", ""],
];

/** A transaction link, short enough for a small screen. */
const shortLink = (href: string) => `cardanoscan …${href.slice(-8)}`;

function Handset({ flip }: { flip?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={flip ? { rotate: "135deg" } : undefined}>
      <path
        fill="currentColor"
        d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.6a1 1 0 0 1-.25 1z"
      />
    </svg>
  );
}

export interface FeaturePhoneProps {
  /** The phone's (made-up) number, shown in the status bar. */
  number: string;
  /** The text on the screen: the menu's reply without its CON/END word. */
  screen: string;
  /** What is typed but not sent yet. */
  input: string;
  busy: boolean;
  /** A USSD session is open: the green key sends instead of calling. */
  inSession: boolean;
  onInput: (value: string) => void;
  onCall: () => void;
  onEnd: () => void;
  /** Type the service code and call it. */
  onDialService: () => void;
}

export function FeaturePhone(p: FeaturePhoneProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") p.onCall();
    if (e.key === "Escape") p.onEnd();
  };
  return (
    <div className="phone-handset">
      <div className="phone-handset__top" aria-hidden="true">
        <span className="phone-handset__speaker" />
        <span className="phone-handset__brand">Seedproof</span>
      </div>
      <div className="phone-lcd">
        <div className="phone-lcd__bar">
          <span className="phone-lcd__bars" aria-hidden="true">
            ▮▮▮▯
          </span>
          <span>{p.number}</span>
        </div>
        <p className="phone-lcd__text" role="status" aria-live="polite" aria-busy={p.busy}>
          {p.busy ? (
            <span className="phone-lcd__busy">Sending</span>
          ) : (
            splitLinks(p.screen).map((part, i) =>
              part.href ? (
                <a key={i} href={part.href} target="_blank" rel="noreferrer" title={part.href}>
                  {shortLink(part.href)}
                </a>
              ) : (
                <span key={i}>{part.text}</span>
              ),
            )
          )}
        </p>
        <label className="phone-lcd__line">
          <span aria-hidden="true">&gt;</span>
          <span className="sr-only">Typed on the phone</span>
          <input
            value={p.input}
            onChange={(e) => p.onInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={p.inSession ? "type, then Send" : DIAL}
            spellCheck={false}
            autoComplete="off"
            maxLength={120}
          />
        </label>
      </div>

      <div className="phone-handset__soft">
        <button type="button" className="phone-key phone-key--call" onClick={p.onCall} disabled={p.busy}>
          <Handset /> {p.inSession ? "Send" : "Call"}
        </button>
        <button
          type="button"
          className="phone-key phone-key--clear"
          onClick={() => p.onInput(p.input.slice(0, -1))}
          disabled={p.busy || p.input === ""}
          aria-label="Delete the last character"
        >
          C
        </button>
        <button type="button" className="phone-key phone-key--end" onClick={p.onEnd}>
          <Handset flip /> End
        </button>
      </div>

      <div className="phone-keypad">
        {KEYS.map(([digit, letters]) => (
          <button
            key={digit}
            type="button"
            className="phone-key"
            onClick={() => p.onInput(p.input + digit)}
            disabled={p.busy}
            aria-label={digit}
          >
            <span className="phone-key__digit">{digit}</span>
            <span className="phone-key__letters" aria-hidden="true">
              {letters}
            </span>
          </button>
        ))}
      </div>

      <p className="phone-handset__hint">
        {p.inSession ? (
          "Type your choice and press Send."
        ) : (
          <>
            Dial {DIAL} and press Call, or{" "}
            <button type="button" className="link" onClick={p.onDialService} disabled={p.busy}>
              dial it for me
            </button>
            .
          </>
        )}
      </p>
    </div>
  );
}
