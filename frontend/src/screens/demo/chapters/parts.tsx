import type { CSSProperties } from "react";

import { DEMO_BAGS } from "../../../lib/autoplay";

// Pieces several chapters draw: icons, a wallet, the vault of locked money.
// They render a chapter's first state; beats change them through data-r.

// Lucide icons (ISC licence): https://lucide.dev
const ICONS = {
  satellite: [
    "m13.5 6.5-3.148-3.148a1.205 1.205 0 0 0-1.704 0L6.352 5.648a1.205 1.205 0 0 0 0 1.704L9.5 10.5",
    "M16.5 7.5 19 5",
    "m17.5 10.5 3.148 3.148a1.205 1.205 0 0 1 0 1.704l-2.296 2.296a1.205 1.205 0 0 1-1.704 0L13.5 14.5",
    "M9 21a6 6 0 0 0-6-6",
    "M9.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l4.296-4.296a1.205 1.205 0 0 0 0-1.704l-2.296-2.296a1.205 1.205 0 0 0-1.704 0z",
  ],
  camera: [
    "M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z",
    "M15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  ],
  droplets: [
    "M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05",
    "M12.56 6.6A11 11 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97",
  ],
  hourglass: [
    "M5 22h14",
    "M5 2h14",
    "M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22",
    "M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2",
  ],
  sprout: ["M14 9.536V7a4 4 0 0 1 4-4h1.5a.5.5 0 0 1 .5.5V5a4 4 0 0 1-4 4 4 4 0 0 0-4 4c0 2 1 3 1 5a5 5 0 0 1-1 3", "M4 9a5 5 0 0 1 8 4 5 5 0 0 1-8-4", "M5 21h14"],
  store: [
    "M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5",
    "M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244",
    "M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05",
  ],
  check: ["M20 6 9 17l-5-5"],
  tag: [
    "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",
    "M8 7.5a.5.5 0 1 1-1 0 .5.5 0 0 1 1 0",
  ],
  sound: [
    "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
    "M16 9a5 5 0 0 1 0 6",
    "M19.364 18.364a9 9 0 0 0 0-12.728",
  ],
  mute: [
    "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
    "M22 9l-6 6",
    "M16 9l6 6",
  ],
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "cx-ic" }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

type WalletProps = {
  /** The data-r name of the card (the amount is `<r>Amt`, the sub line `<r>Sub`). */
  r: string;
  icon: IconName;
  name: string;
  amount: string;
  unit: string;
  sub?: string;
  style?: CSSProperties;
};

/** A wallet card: whose it is, and how much it holds. */
export function Wallet({ r, icon, name, amount, unit, sub, style }: WalletProps) {
  return (
    <div className="cx-wallet" data-r={r} style={style}>
      <Icon name={icon} />
      <div>
        <span className="cx-wallet__name">{name}</span>
        <span className="cx-wallet__amt" data-r={`${r}Amt`}>
          {amount}
        </span>
        <span className="cx-wallet__unit">{unit}</span>
        {sub !== undefined && (
          <span className="cx-wallet__sub" data-r={`${r}Sub`}>
            {sub}
          </span>
        )}
      </div>
    </div>
  );
}

export type VaultState = "empty" | "full" | "paid1";

type VaultProps = {
  /** The data-r name (the total is `<r>Total`; cells are its `.cx-cell` children, bag 1 first). */
  r: string;
  state: VaultState;
  /** tUSD per bag, as a whole number (20). */
  perBag: number;
  mini?: boolean;
  style?: CSSProperties;
};

/**
 * The Seedproof contract's locked money: one cell per bag. empty: open and
 * waiting; full: every bag's money locked; paid1: bag 1 paid out.
 */
export function Vault({ r, state, perBag, mini = false, style }: VaultProps) {
  const total = state === "empty" ? 0 : perBag * (DEMO_BAGS - (state === "paid1" ? 1 : 0));
  const cls = ["cx-vault", mini ? "cx-vault--mini" : "", state === "empty" ? "is-open" : "is-locked"].filter(Boolean).join(" ");
  return (
    <div className={cls} data-r={r} style={style}>
      <div className="cx-vault__head">
        <svg className="cx-lock" viewBox="0 0 24 24" aria-hidden="true">
          <path className="cx-lock__shackle" d="M7 11V7a5 5 0 0 1 10 0v4" />
          <rect className="cx-lock__body" width="18" height="11" x="3" y="11" rx="2" />
        </svg>
        <b>Seedproof contract</b>
        <span className="cx-vault__total">
          <b data-r={`${r}Total`}>{total}</b> tUSD locked
        </span>
      </div>
      <div className="cx-cells">
        {Array.from({ length: DEMO_BAGS }, (_, i) => {
          const paid = state === "paid1" && i === 0;
          return (
            <div key={i} className={`cx-cell${paid ? " is-paid" : state === "empty" ? "" : " is-full"}`}>
              <small>Bag {i + 1}</small>
              <b>{paid ? "paid" : perBag}</b>
            </div>
          );
        })}
      </div>
    </div>
  );
}
