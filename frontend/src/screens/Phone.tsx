import { useCallback, useEffect, useState } from "react";

import { FeaturePhone } from "../components/phone/FeaturePhone";
import { SeedBagCard } from "../components/phone/SeedBagCard";
import { Hanging, Tag } from "../components/tag/Tag";
import { currentLocation, DEMO_FIELD } from "../lib/location";
import { BOT_LINK, type DemoBag, DIAL, dialUssd, fetchDemoBag, newDemoPhone, newSessionId } from "../lib/phone";

// The phone simulator: a farmer with a basic phone and no wallet. Each Send
// is one USSD request to the verifier, carrying the session's inputs so far
// joined by "*", as a mobile network's gateway sends them. The verifier holds
// the phone's wallet and signs for it, the way mobile money holds funds.

const NUMBER_KEY = "seedproof.phone.number";
const IDLE = "Seedproof demo phone.\n\nNo smartphone, no wallet: just this phone.";

type Session = { id: string; inputs: string[] };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function savedNumber(): string {
  const saved = localStorage.getItem(NUMBER_KEY);
  if (saved) return saved;
  const made = newDemoPhone();
  localStorage.setItem(NUMBER_KEY, made);
  return made;
}

export function Phone() {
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
    setFieldNote("Asking your browser for your location…");
    const mine = await currentLocation();
    const at = mine ?? DEMO_FIELD;
    setFieldNote(
      mine
        ? `Sent your browser's location, ${at.lat}, ${at.lon}.`
        : `Your browser did not share a location, so the phone sent the demo farm near Mukono, ${at.lat}, ${at.lon}.`,
    );
    // The same as choosing 4, then 2, and typing lat,lon.
    await send(newSessionId(), ["4", "2", `${at.lat},${at.lon}`]);
  };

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
        <p className="lede">Dial {DIAL} on any phone, or open the Telegram bot. Same menu, same contract.</p>
        <ul className="phone-facts">
          <li>Activate cover with the code in the bag.</li>
          <li>Report failed seed with no photo. Satellites carry the claim.</li>
          <li>Rain cover is added by itself and pays by itself.</li>
        </ul>
        <p className="phone-bot">
          <a className="link" href={BOT_LINK} target="_blank" rel="noreferrer">
            Open the Telegram bot<span className="sr-only"> (opens in a new tab)</span>
          </a>
          <span className="small muted">There you can also share your location and send a photo with a claim.</span>
        </p>
      </header>

      <div className="phone-device">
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
        <p className="small muted">
          Demo number <span className="mono">{number}</span>.{" "}
          <button type="button" className="link" onClick={newNumber}>
            Use a new number
          </button>
        </p>
      </div>

      <div className="phone-bag-area">
        <div className="phone-bag-col">
          <SeedBagCard bag={bag} onType={setInput} onAnother={loadBag} />
          <section className="phone-field" aria-labelledby="phone-field-title">
            <h2 id="phone-field-title">Your field</h2>
            <p className="small muted">
              The satellite checks look at your field. Set it before you activate: it goes on chain with the cover. On a real
              phone you would type it under 4.
            </p>
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => void shareLocation()} disabled={busy}>
              Share my location
            </button>
            {fieldNote && (
              <p className="small muted" role="status">
                {fieldNote}
              </p>
            )}
          </section>
        </div>
        {typeof bag === "object" && (
          <figure className="phone-holds">
            <Hanging size="sm" len={5}>
              <Tag
                size="sm"
                rows={[
                  ["Bag", String(bag.bag)],
                  ["Batch", `${bag.batch}…`],
                  ["Held by", number],
                ]}
              />
            </Hanging>
            <figcaption>What the farmer holds after choosing 1 and typing this bag's code</figcaption>
          </figure>
        )}
      </div>

      <p className="phone-note">
        Phone wallets are demo wallets the service holds for the farmer, the way mobile money does. Cash-out is simulated.
      </p>
    </div>
  );
}
