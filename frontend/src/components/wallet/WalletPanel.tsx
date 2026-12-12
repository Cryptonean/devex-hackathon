import { waitForTx } from "devex-hackathon-off-chain";
import { useEffect, useRef, useState } from "react";

import type { Role, RoleWallets, ScreenProps } from "../../App";
import { getProvider } from "../../lib/chain";
import { requestTap } from "../../lib/claim";
import { connectBrowserWallet, createDemoWallets, demoWallet, listBrowserWallets } from "../../lib/wallets";
import { ActionButton, ActionStatus, TxRef, useAction } from "../Step";
import "./wallet.css";

// "Connect a wallet": a browser wallet (Lace, Eternl, ...) for either role, or
// two demo wallets made in this browser and filled from the tap.

export type WalletPanelProps = ScreenProps & {
  open: boolean;
  onClose: () => void;
  /** A browser wallet for one role, or both demo wallets once funded. */
  onWallets: (w: RoleWallets) => void;
};

const ROLE_NAMES: Record<Role, string> = { company: "seed company", farmer: "farmer" };

function BrowserWallets({ onWallets }: { onWallets: (w: RoleWallets) => void }) {
  const found = listBrowserWallets();
  const action = useAction();
  const [last, setLast] = useState<{ id: string; name: string; role: Role }>();
  const connect = (id: string, name: string, role: Role) => {
    setLast({ id, name, role });
    void action.run(async (stage) => {
      stage(`Asking ${name} to connect as the ${ROLE_NAMES[role]}…`);
      const w = await connectBrowserWallet(id);
      onWallets({ [role]: w });
    }, `${name} is connected as the ${ROLE_NAMES[role]}.`);
  };
  const running = action.state.status === "running";

  if (found.length === 0) {
    return (
      <p className="wallet-none">
        No browser wallet found. Install Lace or Eternl, switch it to preprod, then reload this page.
      </p>
    );
  }
  return (
    <>
      <ul className="wallet-list">
        {found.map((w) => (
          <li key={w.id} className="wallet-item">
            {w.icon ? (
              <img className="wallet-ico" src={w.icon} alt="" width={36} height={36} />
            ) : (
              <span className="wallet-ico wallet-ico--letter" aria-hidden="true">
                {w.name.charAt(0).toUpperCase()}
              </span>
            )}
            <b className="wallet-name">{w.name}</b>
            <span className="wallet-uses">
              <button
                type="button"
                className="btn btn--sm"
                disabled={running}
                onClick={() => connect(w.id, w.name, "farmer")}
                aria-label={`Use ${w.name} as farmer`}
              >
                Use as farmer
              </button>
              <button
                type="button"
                className="btn btn--quiet btn--sm"
                disabled={running}
                onClick={() => connect(w.id, w.name, "company")}
                aria-label={`Use ${w.name} as seed company`}
              >
                Use as seed company
              </button>
            </span>
          </li>
        ))}
      </ul>
      {last && <ActionStatus state={action.state} onRetry={() => connect(last.id, last.name, last.role)} />}
    </>
  );
}

/** How long "ready and funded" shows before the panel closes. */
const READY_MS = 1_500;

export function WalletPanel({ open, onClose, onWallets, session, update, addActivity, changed }: WalletPanelProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const demo = useAction();

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  // Once both demo wallets are funded, show that for a moment, then close.
  useEffect(() => {
    if (demo.state.status !== "done") return;
    const timer = setTimeout(() => dialog.current?.close(), READY_MS);
    return () => clearTimeout(timer);
  }, [demo.state.status]);

  // Esc, the Close button, a backdrop click or a chosen wallet all end here.
  const closed = () => {
    onClose();
    opener.current?.focus();
  };

  const startDemo = () =>
    demo.run(async (stage) => {
      stage("Making two test wallets in this browser…");
      const words = session.demo ?? createDemoWallets();
      if (!session.demo) update((s) => ({ ...s, demo: words }));
      const company = await demoWallet(words.company, "Demo seed company");
      const farmer = await demoWallet(words.farmer, "Demo farmer");
      // Hand the wallets over before funding, as before: a failed tap still leaves them usable.
      onWallets({ company, farmer });
      let txHash = session.tapTx;
      if (!txHash) {
        stage("Asking the tap for test ADA and 1,000 tUSD. It waits for the chain: about 20–60 seconds…");
        txHash = await requestTap({ company: company.address, farmer: farmer.address });
        addActivity({ label: "Tap: test funds for both wallets", txHash, at: Date.now() });
        stage("Funds sent. Waiting until the wallets show them…", txHash);
        await waitForTx(getProvider(), txHash, farmer.address);
        const funded = txHash;
        update((s) => ({ ...s, tapTx: funded }));
        changed();
      }
      return txHash;
    }, "Both demo wallets are ready and funded.");

  return (
    <dialog
      ref={dialog}
      className="wallet-panel"
      aria-labelledby="wallet-panel-title"
      onClose={closed}
      onClick={(e) => {
        // A click on the dialog itself, not its content, is a click on the backdrop.
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
    >
      <div className="wallet-panel__body">
        <header className="wallet-panel__head">
          <h2 id="wallet-panel-title">Connect a wallet</h2>
          <button type="button" className="link wallet-panel__close" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        <p className="wallet-panel__say">Use your own wallet on preprod, for either role. No wallet settings needed.</p>

        <BrowserWallets onWallets={onWallets} />

        <p className="wallet-panel__fine">
          As the farmer, your wallet needs a little test ADA. As the seed company it also needs tUSD, which the demo company
          wallet already has.
        </p>

        <section className="wallet-or" aria-label="Demo wallets">
          <p>
            <b>No wallet?</b> Use two demo wallets made in this browser and filled with test money.
          </p>
          <ActionButton kind="quiet" small label="Use demo wallets" action={demo} onRun={() => void startDemo()} />
          {session.tapTx && demo.state.status === "idle" && (
            <p className="small muted wallet-or__tap">
              Already funded by tap transaction <TxRef hash={session.tapTx} />
            </p>
          )}
        </section>
      </div>
    </dialog>
  );
}
