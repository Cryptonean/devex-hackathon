import { useEffect, useState } from "react";

import type { Role } from "../App";
import { getProvider, record } from "../lib/chain";
import { fmtUnits } from "../lib/format";
import type { RoleWallet } from "../lib/wallets";

// One line under the role switch: whose wallet plays this role, and what it holds.

const STABLE_UNIT = (record.stable?.policyId ?? "") + (record.stable?.name ?? "");

type Balance = { ada: bigint; tusd: bigint };

async function balanceOf(address: string): Promise<Balance> {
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

/** Down to two decimals: 14512345n → "14.51". */
const brief = (units: bigint) => fmtUnits(units - (units % 10_000n));

type Props = { role: Role; wallet: RoleWallet; refreshKey: number };

export function WalletLine({ role, wallet, refreshKey }: Props) {
  const [balance, setBalance] = useState<Balance | "error">();
  const [tick, setTick] = useState(0);
  useEffect(() => {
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

  const whose = wallet.kind === "demo" ? "Demo wallet made in this browser" : `Your ${wallet.name} wallet`;
  // The farmer needs only ADA; tUSD shows when it is there, and always for the company that locks it.
  const amounts =
    typeof balance === "object" &&
    [(role === "company" || balance.tusd > 0n) && `${brief(balance.tusd)} tUSD`, `${brief(balance.ada)} tADA`]
      .filter(Boolean)
      .join(", ");

  return (
    <p className="try-whose" aria-live="polite">
      <span title={wallet.address}>{whose}:</span>{" "}
      {balance === undefined && <span className="muted">reading the balance…</span>}
      {balance === "error" && (
        <>
          <span>balance unavailable.</span>{" "}
          <button type="button" className="link" onClick={() => setTick((t) => t + 1)}>
            Retry
          </button>
        </>
      )}
      {amounts && <b>{amounts}</b>}
    </p>
  );
}
