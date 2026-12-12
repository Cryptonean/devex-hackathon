import { useCallback, useEffect, useRef, useState } from "react";

import { FeaturePhone } from "../components/phone/FeaturePhone";
import { PhoneTour } from "../components/phone/PhoneTour";
import { SeedBagCard } from "../components/phone/SeedBagCard";
import { currentLocation, DEMO_FIELD } from "../lib/location";
import { BOT_LINK, type DemoBag, DIAL, dialUssd, fetchDemoBag, newDemoPhone, newSessionId } from "../lib/phone";

// The phone simulator: a farmer with a basic phone and no wallet. Each Send
// is one USSD request to the verifier, carrying the session's inputs so far
// joined by "*", as a mobile network's gateway sends them. The verifier holds
// the phone's wallet and signs for it, the way mobile money holds funds.
// Beside it, a short video plays the menu through first (PhoneTour).

const NUMBER_KEY = "seedproof.phone.number";
const IDLE = "Seedproof demo phone";

type Session = { id: string; inputs: string[] };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function savedNumber(): string {
  const saved = localStorage.getItem(NUMBER_KEY);
  if (saved) return saved;
  const made = newDemoPhone();
  localStorage.setItem(NUMBER_KEY, made);
  return made;
}

export function Phone({ inView }: { inView: boolean }) {
  const deviceRef = useRef<HTMLDivElement>(null);
  const [number, setNumber] = useState(savedNumber);
  const [session, setSession] = useState<Session | null>(null);
  const [screen, setScreen] = useState(IDLE);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldNote, setFieldNote] = useState<string>();
  const [bag, setBag] = useState<DemoBag | string>();

  const loadBag = useCallback(() => {
    setBag(undefined);
    fetchDemoBag().then(setBag, (e: unknown) => setBag(errorText(e)));
  }, []);
  useEffect(loadBag, [loadBag]);

  /** Send one request for `inputs` and show the reply; a CON reply keeps the session open. */
  async function send(id: string, inputs: string[]): Promise<void> {
    setBusy(true);
    setInput("");
    try {
      const reply = await dialUssd({ sessionId: id, phone: number, text: inputs.join("*") });
      setScreen(reply.slice(4));
      setSession(reply.startsWith("CON ") ? { id, inputs } : null);
      // The bag's code is used now: open another bag.
      if (reply.startsWith("END Covered")) loadBag();
    } catch (e) {
      setScreen(`Network message:\n${errorText(e)}`);
      setSession(null);
    } finally {
      setBusy(false);
    }
  }

  const call = () => {
    if (busy) return;
    if (session) {
      if (input.trim() !== "") void send(session.id, [...session.inputs, input.trim()]);
      return;
    }
    if (input.replace(/\s/g, "") === DIAL) return void send(newSessionId(), []);
    setScreen(input ? `Unknown number or service code.\n\nTry ${DIAL}` : `Type ${DIAL}, then press Call.`);
    setInput("");
  };

  const end = () => {
    setSession(null);
    setScreen(IDLE);
    setInput("");
  };

  const shareLocation = async () => {
    if (busy) return;
    setFieldNote("Finding your location…");
    const mine = await currentLocation();
    const at = mine ?? DEMO_FIELD;
    setFieldNote(mine ? `Sent your location, ${at.lat}, ${at.lon}.` : "Location not shared. Sent the demo farm near Mukono.");
    // The same as choosing 4, then 2, and typing lat,lon.
    await send(newSessionId(), ["4", "2", `${at.lat},${at.lon}`]);
  };

  // "Test yourself" in the video: the cursor goes to the phone's input line.
  const tryIt = () => deviceRef.current?.querySelector("input")?.focus();

  const newNumber = () => {
    if (!confirm("Use a new phone number? It gets a new phone wallet; covers on this number stay with it.")) return;
    const made = newDemoPhone();
    localStorage.setItem(NUMBER_KEY, made);
    setNumber(made);
    end();
  };

  return (
    <div className="phone-screen">
      <header className="phone-intro">
        <h1>No smartphone. No wallet app.</h1>
        <p className="lede">Any basic phone or Telegram. Same menu, same contract.</p>
      </header>

      <div className="phone-tour">
        <PhoneTour inView={inView} onTry={tryIt} />
      </div>

      <div className="phone-device" ref={deviceRef}>
        <FeaturePhone
          number={number}
          screen={screen}
          input={input}
          busy={busy}
          inSession={session !== null}
          onInput={setInput}
          onCall={call}
          onEnd={end}
          onDialService={() => {
            if (!busy) void send(newSessionId(), []);
          }}
        />
      </div>

      <div className="phone-try">
        <ol className="phone-steps">
          <li>
            Dial <span className="mono">{DIAL}</span>
          </li>
          <li>Choose 1</li>
          <li>Type the code from the bag</li>
        </ol>
        <SeedBagCard bag={bag} onType={setInput} onAnother={loadBag} />
      </div>

      <div className="phone-more">
        <div className="phone-links">
          <a className="link" href={BOT_LINK} target="_blank" rel="noreferrer">
            Open the Telegram bot<span className="sr-only"> (new tab)</span>
          </a>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => void shareLocation()} disabled={busy}>
            Share my field location
          </button>
        </div>
        {fieldNote && (
          <p className="small muted" role="status">
            {fieldNote}
          </p>
        )}
        <details className="phone-how">
          <summary>How it works</summary>
          <ul>
            <li>Seed failed? Report it with no photo: satellites check your field.</li>
            <li>Rain cover is added by itself and pays by itself.</li>
            <li>
              Your field goes on chain with the cover, so set it before you activate. On a real phone it is option 4.
            </li>
            <li>The verifier registered this demo batch itself, so anyone can try it.</li>
            <li>On Telegram you can also share your location and send a photo with a claim.</li>
            <li>
              Phone wallets are demo wallets the service holds for the farmer, the way mobile money does. Cash-out is
              simulated.
            </li>
            <li>
              This phone is <span className="mono">{number}</span>.{" "}
              <button type="button" className="link" onClick={newNumber}>
                Use a new number
              </button>
            </li>
          </ul>
        </details>
      </div>
    </div>
  );
}
