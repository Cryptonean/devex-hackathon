import { useEffect, useState } from "react";

import type { Role, RoleWallets } from "../App";
import { getProvider, record } from "../lib/chain";
import { fmtUnits, shortHash } from "../lib/format";
import type { RoleWallet } from "../lib/wallets";

// The strip under the header: who is playing each role, and what they hold.

const STABLE_UNIT = (record.stable?.policyId ?? "") + (record.stable?.name ?? "");
const ROLE_NAMES: Record<Role, string> = { company: "Seed company", farmer: "Farmer" };

type Balance = { ada: bigint; tusd: bigint } | "error" | undefined;

async function balanceOf(address: string): Promise<{ ada: bigint; tusd: bigint }> {
  const utxos = await getProvider().fetchAddressUTxOs(address);
  let ada = 0n;
  let tusd = 0n;
  for (const u of utxos) {
    for (const a of u.output.amount) {
      if (a.unit === "lovelace") ada += BigInt(a.quantity);
      if (a.unit === STABLE_UNIT) tusd += BigInt(a.quantity);
    }
  }
  return { ada, tusd };
}

function WalletCard({ role, wallet, refreshKey }: { role: Role; wallet?: RoleWallet; refreshKey: number }) {
  const [balance, setBalance] = useState<Balance>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!wallet) return;
    let live = true;
    setBalance(undefined);
    balanceOf(wallet.address).then(
      (b) => live && setBalance(b),
      () => live && setBalance("error"),
    );
    return () => {
      live = false;
    };
  }, [wallet, refreshKey, tick]);

  return (
    <div className={`wallet${wallet ? "" : " wallet--empty"}`}>
      <p className="wallet__role">{ROLE_NAMES[role]}</p>
      {wallet ? (
        <>
          <p className="wallet__name">
            {wallet.name} <span className="muted">({wallet.kind === "demo" ? "test wallet" : "browser wallet"})</span>
          </p>
          <p className="mono wallet__addr" title={wallet.address}>
            {shortHash(wallet.address, 12)}
          </p>
          <p className="wallet__balance" aria-live="polite">
            {balance === undefined && <span className="muted">Reading balance…</span>}
            {balance === "error" && (
              <>
                <span>Balance unavailable.</span>{" "}
                <button type="button" className="link" onClick={() => setTick((t) => t + 1)}>
                  Retry
                </button>
              </>
            )}
            {typeof balance === "object" && (
              <>
                <span className="mono">{fmtUnits(balance.ada)}</span> tADA · <span className="mono">{fmtUnits(balance.tusd)}</span> tUSD{" "}
                <button type="button" className="link" onClick={() => setTick((t) => t + 1)} aria-label={`Refresh the ${ROLE_NAMES[role]} balance`}>
                  Refresh
                </button>
              </>
            )}
          </p>
        </>
      ) : (
        <p className="muted">No wallet yet</p>
      )}
    </div>
  );
}

export function Wallets({ wallets, refreshKey, onReset }: { wallets: RoleWallets; refreshKey: number; onReset?: () => void }) {
  if (!wallets.company && !wallets.farmer && !onReset) return null;
  return (
    <aside className="wallets page" aria-label="Wallets">
      <WalletCard role="company" wallet={wallets.company} refreshKey={refreshKey} />
      <WalletCard role="farmer" wallet={wallets.farmer} refreshKey={refreshKey} />
      {onReset && (
        <button type="button" className="btn btn--quiet wallets__reset" onClick={onReset}>
          Reset demo
        </button>
      )}
    </aside>
  );
}
