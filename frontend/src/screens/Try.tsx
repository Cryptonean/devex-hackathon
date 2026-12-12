import type { Role, ScreenProps } from "../App";
import { Hanging, TagOutline } from "../components/tag/Tag";
import { WalletLine } from "../components/Wallets";
import { Company } from "./Company";
import { Farmer } from "./Farmer";
import "./try.css";

// Try it yourself: play the seed company or the farmer with a demo wallet
// made in this browser or your own wallet.

export type TryProps = ScreenProps & {
  role: Role;
  onRole: (role: Role) => void;
  /** Open the Connect wallet panel. */
  onConnect: () => void;
  /** Forget the demo wallets and batches in this browser (asks first). */
  onReset: () => void;
  /** Changes when balances should be read again. */
  refreshKey: number;
  /** A bag label the seed company handed to the farmer. */
  labelForFarmer: string;
  onGiveLabel: (label: string) => void;
};

const ROLES: { role: Role; label: string; name: string }[] = [
  { role: "company", label: "Seed company", name: "seed company" },
  { role: "farmer", label: "Farmer", name: "farmer" },
];

export function Try(props: TryProps) {
  const { role, onRole, onConnect, onReset, refreshKey, labelForFarmer, onGiveLabel, ...screen } = props;
  const { wallets, session } = screen;
  const wallet = wallets[role];
  const name = ROLES.find((r) => r.role === role)!.name;
  const canReset = Boolean(wallets.company || wallets.farmer || session.demo || session.batches.length > 0);

  return (
    <div className="try-page">
      <div className="try-bar">
        <div className="try-seg" role="group" aria-label="Play as">
          {ROLES.map((r) => (
            <button key={r.role} type="button" aria-pressed={role === r.role} onClick={() => onRole(r.role)}>
              {r.label}
            </button>
          ))}
        </div>
        <div className="try-bar__who">
          {wallet && <WalletLine role={role} wallet={wallet} refreshKey={refreshKey} />}
          <span className="try-bar__links">
            {wallet && (
              <button type="button" className="link small" onClick={onConnect}>
                Use another wallet
              </button>
            )}
            {canReset && (
              <button type="button" className="link small" onClick={onReset}>
                Reset demo
              </button>
            )}
          </span>
        </div>
      </div>

      {!wallet && (
        <section className="try-empty" aria-labelledby="try-empty-title">
          <div>
            <h1 id="try-empty-title">Play the {name}.</h1>
            <p className="lede">
              {session.demo && !wallets.company && !wallets.farmer
                ? "Bringing back the demo wallets made in this browser…"
                : `Pick a wallet for the ${name}. Two demo wallets made in this browser, filled with test money, need no extension.`}
            </p>
            <div className="try-empty__acts">
              <button type="button" className="btn" onClick={onConnect}>
                Use demo wallets
              </button>
              <button type="button" className="btn btn--quiet" onClick={onConnect}>
                Connect wallet
              </button>
            </div>
          </div>
          <Hanging size="sm" className="try-empty__tag">
            <TagOutline title="No wallet yet" sub={`for the ${name}`} />
          </Hanging>
        </section>
      )}
      {wallet && role === "company" && <Company {...screen} company={wallet} onGiveLabel={onGiveLabel} />}
      {wallet && role === "farmer" && <Farmer {...screen} farmer={wallet} initialLabel={labelForFarmer} />}
    </div>
  );
}
