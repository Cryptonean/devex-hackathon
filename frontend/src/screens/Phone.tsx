import { useState } from "react";

import { FeaturePhone } from "../components/phone/FeaturePhone";
import { SeedBagCard } from "../components/phone/SeedBagCard";
import { currentLocation, DEMO_FIELD } from "../lib/location";
import { BOT_LINK, DIAL, dialUssd, newDemoPhone, newSessionId } from "../lib/phone";

// The phone simulator: a farmer with a basic phone and no wallet. Each Send
// is one USSD request to the verifier, carrying the session's inputs so far
// joined by "*", as a mobile network's gateway sends them. The verifier holds
// the phone's wallet and signs for it, the way mobile money holds funds.

const NUMBER_KEY = "seedproof.phone.number";
const IDLE = "Seedproof demo phone.\n\nNo smartphone, no wallet: just this phone.";

type Session = { id: string; inputs: string[] };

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
  const [bagKey, setBagKey] = useState(0);

  /** Send one request for `inputs` and show the reply; a CON reply keeps the session open. */
  async function send(id: string, inputs: string[]): Promise<void> {
    setBusy(true);
    setInput("");
    try {
      const reply = await dialUssd({ sessionId: id, phone: number, text: inputs.join("*") });
      setScreen(reply.slice(4));
      setSession(reply.startsWith("CON ") ? { id, inputs } : null);
      // The bag's code is used now: open another bag.
      if (reply.startsWith("END Covered")) setBagKey((k) => k + 1);
    } catch (e) {
      setScreen(`Network message:\n${e instanceof Error ? e.message : String(e)}`);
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
    <div className="screen">
      <h1>Phone</h1>
      <p className="lede">
        Most smallholder farmers have a basic phone, not a smartphone or a crypto wallet. They get the same cover by dialling{" "}
        {DIAL}: a USSD menu that works on any phone.
      </p>
      <div className="phone-page">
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
        <div className="phone-side">
          <SeedBagCard onType={(code) => setInput(code)} refreshKey={bagKey} />

          <section className="phone-field" aria-labelledby="phone-field-title">
            <h2 id="phone-field-title">Your field</h2>
            <p className="small">
              The satellite checks look at your field. Set it before you activate: it goes on chain with the cover. On a real
              phone you would type it under 4.
            </p>
            <button type="button" className="btn btn--quiet" onClick={shareLocation} disabled={busy}>
              Share my location
            </button>
            {fieldNote && (
              <p className="small muted" role="status">
                {fieldNote}
              </p>
            )}
          </section>

          <section className="phone-guide" aria-labelledby="phone-guide-title">
            <h2 id="phone-guide-title">How it works</h2>
            <ol className="small">
              <li>Dial {DIAL}. The first call opens a wallet for this phone number and funds it with test money.</li>
              <li>Choose 1 and type the code from the seed bag. The cover goes on chain from the phone's wallet.</li>
              <li>
                Seeds did not sprout? Choose 3. No photo is needed: the satellite and rain members of the verifier committee
                check the field, and 2 of 3 must agree.
              </li>
              <li>The payout lands in the phone's wallet in tUSD. Cash-out to mobile money is simulated in this demo.</li>
            </ol>
            <p className="small">
              The verifier holds the keys of the phone's wallet and signs for the farmer, the way mobile money holds funds.
              Phone numbers are stored only as keyed hashes.
            </p>
            <p className="small">
              On Telegram? The same menu is at{" "}
              <a href={BOT_LINK} target="_blank" rel="noreferrer">
                @SeedProof_bot
              </a>
              , where you can also share your location and send a photo with a claim.
            </p>
            <p className="small muted">
              Demo number {number}.{" "}
              <button type="button" className="link" onClick={newNumber}>
                Use a new number
              </button>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
