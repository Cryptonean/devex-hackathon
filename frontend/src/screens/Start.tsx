import type { TxWallet } from "@meshsdk/core";
import { waitForTx } from "devex-hackathon-off-chain";
import { useEffect, useState } from "react";

import type { Role, RoleWallets, ScreenProps } from "../App";
import { ActionButton, ActionStatus, TxRef, useAction } from "../components/Step";
import { checkDeployment, DEPLOYED_POLICY_ID, getContract, getProvider, record, verifierUrl } from "../lib/chain";
import { requestTap } from "../lib/claim";
import { fmtUnits, shortHash } from "../lib/format";
import { connectBrowserWallet, createDemoWallets, demoWallet, listBrowserWallets } from "../lib/wallets";
import { VerifyCover } from "../components/cip113/VerifyCover";
import { CheckPayout } from "../components/MithrilProof";

type Props = ScreenProps & { onWallets: (w: RoleWallets) => void; onDone: () => void };

// Reading the contract needs no wallet: this one is never asked for anything.
const READ_ONLY = { getChangeAddress: async () => Promise.reject(new Error("read only")) } as TxWallet;

type Deployment = { policyId: string; fee: bigint; paused: boolean; problem: string | null } | { error: string };

function DeploymentCard() {
  const [info, setInfo] = useState<Deployment>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setInfo(undefined);
    (async () => {
      const contract = await getContract(READ_ONLY);
      const { params } = await contract.settings();
      setInfo({ policyId: contract.policyId, fee: params.feePerBag, paused: params.paused, problem: checkDeployment(contract) });
    })().catch((e: unknown) =>
      setInfo({ error: `Could not read the contract from preprod: ${e instanceof Error ? e.message : String(e)}` }),
    );
  }, [tick]);

  return (
    <aside className="ledger" aria-label="The contract on preprod">
      <h2 className="ledger__title">On preprod now</h2>
      {info === undefined && <p className="muted">Reading the contract from the chain…</p>}
      {info && "error" in info && (
        <div className="status status--error" role="alert">
          <p>{info.error}</p>
          <button type="button" className="btn btn--quiet" onClick={() => setTick((t) => t + 1)}>
            Retry
          </button>
        </div>
      )}
      {info && !("error" in info) && (
        <dl className="ledger__list">
          <dt>Contract (batch policy ID)</dt>
          <dd className="mono break" data-testid="policy-id">
            {info.policyId}
          </dd>
          <dd className={info.problem ? "status--error" : "ok"}>
            {info.problem ?? "Matches the deployment record, read from the chain."}
          </dd>
          <dt>Protocol fee</dt>
          <dd>
            <span className="mono">{fmtUnits(info.fee)}</span> tUSD per bag {info.paused && <strong>· paused</strong>}
          </dd>
          <dt>Cover policy (CIP-113)</dt>
          <dd className="mono">{shortHash(record.covers?.coverPolicy ?? "", 10)}</dd>
          <dt>Verifier</dt>
          <dd className="mono break">{verifierUrl()}</dd>
        </dl>
      )}
    </aside>
  );
}

function BrowserWallets({ onWallets }: { onWallets: (w: RoleWallets) => void }) {
  const found = listBrowserWallets();
  const action = useAction();
  const [last, setLast] = useState<{ id: string; role: Role }>();
  const connect = (id: string, role: Role) => {
    setLast({ id, role });
    void action.run(async (stage) => {
      stage("Asking the wallet to connect…");
      const w = await connectBrowserWallet(id);
      onWallets({ [role]: w });
    }, "Connected.");
  };
  if (found.length === 0) {
    return (
      <p className="muted">
        No browser wallet found. Install Lace or Eternl, switch it to preprod, then reload this page.
      </p>
    );
  }
  return (
    <>
      <ul className="wallet-picker">
        {found.map((w) => (
          <li key={w.id}>
            {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
            <span>{w.name}</span>
            <button type="button" className="btn btn--quiet" onClick={() => connect(w.id, "company")}>
              as seed company
            </button>
            <button type="button" className="btn btn--quiet" onClick={() => connect(w.id, "farmer")}>
              as farmer
            </button>
          </li>
        ))}
      </ul>
      {last && (
        <div className="action">
          <ActionStatus state={action.state} onRetry={() => connect(last.id, last.role)} />
        </div>
      )}
      <p className="small muted">
        The wallet must be on preprod and hold some test ADA. Use the demo wallet for the other role, or a second
        browser wallet.
      </p>
    </>
  );
}

export function Start({ session, update, addActivity, changed, wallets, onWallets, onDone }: Props) {
  const demo = useAction();
  const ready = Boolean(session.tapTx && wallets.company && wallets.farmer);

  const startDemo = () =>
    demo.run(async (stage) => {
      stage("Making two test wallets in this browser…");
      const words = session.demo ?? createDemoWallets();
      if (!session.demo) update((s) => ({ ...s, demo: words }));
      const company = await demoWallet(words.company, "Demo seed company");
      const farmer = await demoWallet(words.farmer, "Demo farmer");
      onWallets({ company, farmer });
      if (session.tapTx) return session.tapTx;
      stage("Asking the tap for test ADA and 1,000 tUSD. It waits for the chain: about 20–60 seconds…");
      const txHash = await requestTap({ company: company.address, farmer: farmer.address });
      addActivity({ label: "Tap: test funds for both wallets", txHash, at: Date.now() });
      stage("Funds sent. Waiting until the wallets show them…", txHash);
      await waitForTx(getProvider(), txHash, farmer.address);
      update((s) => ({ ...s, tapTx: txHash }));
      changed();
      return txHash;
    }, "Both wallets are funded.");

  return (
    <div className="start">
      <section className="intro" aria-labelledby="intro-title">
        <h1 id="intro-title">A bag of seed that pays out if it fails.</h1>
        <p className="lede">
          A seed company locks money on Cardano before it sells a batch. A farmer types the code from inside the bag to
          be covered, and is paid if the field does not sprout.
        </p>
      </section>

      <div className="start__grid">
        <div className="choices">
          <article className="choice choice--hero">
            <h2>Watch the whole journey</h2>
            <p>
              One click runs every step with real preprod transactions, in about six to seven minutes: funding, a batch, two
              covers, a claim checked by AI and satellite data, the payout, weather cover, and the CIP-113 rules saying
              no to moving a cover.
            </p>
            <a className="btn btn--primary" href="#demo">
              Watch the demo
            </a>
          </article>

          <article className="choice">
            <h2>Or do it step by step</h2>
            <p>
              Two test wallets are made in this browser, one for the seed company and one for the farmer, and funded with
              test ADA and 1,000 tUSD. No wallet extension needed. You play both roles.
            </p>
            <ActionButton label={session.demo ? "Continue demo" : "Start demo"} action={demo} onRun={startDemo} />
            {session.tapTx && demo.state.status !== "running" && (
              <p className="small muted">
                Funded by tap transaction <TxRef hash={session.tapTx} />
              </p>
            )}
            {ready && (
              <button type="button" className="btn btn--primary next" onClick={onDone}>
                Next: register a batch as the seed company
              </button>
            )}
          </article>

          <article className="choice choice--alt">
            <h2>Connect a wallet</h2>
            <p>Use your own CIP-30 wallet (Lace, Eternl, …) on preprod for either role.</p>
            <BrowserWallets onWallets={onWallets} />
          </article>
        </div>
        <DeploymentCard />
      </div>

      <ol className="journey" aria-label="The journey">
        <li>
          <strong>Register</strong> a batch of 8 bags and lock 20 tUSD per bag.
        </li>
        <li>
          <strong>Print</strong> the bag labels. Each holds a one-time code.
        </li>
        <li>
          <strong>Activate</strong> cover as the farmer with a label.
        </li>
        <li>
          <strong>Claim</strong> with a photo. The verifier signs a verdict.
        </li>
        <li>
          <strong>Get paid</strong>: 12 tUSD at once, 8 more over 5 minutes.
        </li>
      </ol>

      <VerifyCover initial={wallets.farmer?.address} />
      <CheckPayout />
    </div>
  );
}
