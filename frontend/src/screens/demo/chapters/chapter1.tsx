import { DEMO_BAGS } from "../../../lib/autoplay";
import { fmtUnits, parseUnits } from "../../../lib/format";
import "./chapter1.css";
import { Vault, Wallet } from "./parts";
import type { BeatContext, ChapterData, ChapterModule, StageProps } from "./types";

// Chapter 1, "Lock the money": the tap funds both wallets, the company locks
// one cell of money per bag, and each cell prints its bag's tag.

// What the tap sends each run, as in verifier/src/tap.ts (TAP_ADA,
// TAP_COLLATERAL, TAP_STABLE): each wallet gets 15 test ADA plus a 5 test ADA
// collateral output, and the company 1,000 tUSD.
const TAP_ADA = 15;
const TAP_COLLATERAL = 5;
const TAP_STABLE = 1_000_000_000n;

/** The protocol fee in tUSD units, read from the register step's details ("Protocol fee: 0.4 tUSD"). */
export function protocolFee(detail?: readonly string[]): bigint | undefined {
  for (const line of detail ?? []) {
    const m = /^Protocol fee: (\d+(?:\.\d{1,6})?) tUSD$/.exec(line.trim());
    if (m) return parseUnits(m[1], "Protocol fee");
  }
  return undefined;
}

/** tUSD units as a plain number of tUSD, and how many decimals it shows. */
const tusd = (units: bigint): [number, number] => [Number(units) / 1e6, fmtUnits(units).split(".")[1]?.length ?? 0];

const lockOf = (d: ChapterData): bigint => d.terms.payoutPerBag * BigInt(DEMO_BAGS);

function Stage({ data }: StageProps) {
  const perBag = fmtUnits(data.terms.payoutPerBag);
  return (
    <>
      <span className="cx-c1-faucet" data-r="faucet">
        Test faucet
      </span>
      <p className="cx-c1-skip cx-later" style={{ left: 0, top: "8.4em" }} data-r="fundSkip">
        Not run here
      </p>
      <Wallet r="co" icon="store" name="Seed company" amount="0" unit="tUSD" style={{ left: 0, top: "12em" }} />
      <Wallet r="fa" icon="sprout" name="Farmer" amount="0" unit="test ADA" style={{ left: 0, top: "23em" }} />
      <div className="cx-c1-printer" data-r="printer">
        {Array.from({ length: DEMO_BAGS }, (_, i) => (
          <div key={i} className="cx-c1-mt">
            <div>
              <i />
              <b>Bag {i + 1}</b>
              {/* The bag's code is secret: never shown. */}
              <span>•••••</span>
            </div>
          </div>
        ))}
      </div>
      <Vault r="vault" state="empty" perBag={tusd(data.terms.payoutPerBag)[0]} style={{ left: "22em", top: "18.4em" }} />
      <p className="cx-c1-under cx-later" data-r="note">
        Locked before any bag is sold
        <small>
          {perBag} tUSD for each of {DEMO_BAGS} bags
        </small>
      </p>
      <p className="cx-c1-skip cx-later" style={{ left: "22em", top: "30.4em" }} data-r="lockSkip">
        Not run here
      </p>
      <p className="cx-c1-fee cx-later" data-r="fee" />
    </>
  );
}

/** Take the protocol fee off the company once the run has reported it (the lock is sent). */
function payFee({ tk, r, data }: BeatContext): void {
  if (r.fee.classList.contains("is-on")) return;
  const d = data();
  const fee = protocolFee(d.steps.register?.detail);
  if (fee === undefined) return;
  const lock = lockOf(d);
  const [before] = tusd(TAP_STABLE - lock);
  const [after, decimals] = tusd(TAP_STABLE - lock - fee);
  tk.count(r.coAmt, before, after, 300, decimals);
  r.fee.textContent = `paid ${fmtUnits(lock)} + ${fmtUnits(fee)} fee`;
  r.fee.classList.add("is-on");
}

export const chapter1: ChapterModule = {
  Stage,
  beats: {
    "1.1": async ({ tk, r, skipped }) => {
      if (skipped) return void r.fundSkip.classList.add("is-on");
      const [stable] = tusd(TAP_STABLE);
      const third = stable / 3;
      await tk.fly(r.faucet, r.co, {
        n: 3,
        onLand: (i) => {
          tk.count(r.coAmt, i * third, i === 2 ? stable : (i + 1) * third, 260);
          tk.bump(r.co);
        },
      });
      // Two outputs land in the farmer's wallet: the ADA, then the collateral.
      await tk.fly(r.faucet, r.fa, {
        n: 2,
        onLand: (i) => {
          tk.count(r.faAmt, i ? TAP_ADA : 0, i ? TAP_ADA + TAP_COLLATERAL : TAP_ADA, 260);
          tk.bump(r.fa);
        },
      });
    },

    "1.2": async (ctx) => {
      const { tk, r, skipped } = ctx;
      if (skipped) return void r.lockSkip.classList.add("is-on");
      const d = ctx.data();
      const [perBag] = tusd(d.terms.payoutPerBag);
      const [stable] = tusd(TAP_STABLE);
      const cells = [...r.vault.querySelectorAll<HTMLElement>(".cx-cell")];
      await Promise.all(
        cells.map(async (cell, i) => {
          await tk.wait(i * 330);
          await tk.fly(r.co, cell, { lift: 5, ms: 700 });
          cell.classList.add("is-full");
          tk.count(r.vaultTotal, i * perBag, (i + 1) * perBag, 220);
          tk.count(r.coAmt, stable - i * perBag, stable - (i + 1) * perBag, 220);
        }),
      );
      await tk.wait(350);
      r.vault.classList.replace("is-open", "is-locked");
      if (!tk.fast) r.vault.classList.add("is-shut");
      r.note.classList.add("is-on");
      payFee(ctx);
    },

    "1.3": async (ctx) => {
      const { tk, r, skipped } = ctx;
      if (skipped) return void r.lockSkip.classList.add("is-on");
      payFee(ctx);
      for (const tag of r.printer.children) {
        tag.classList.add("is-out");
        await tk.wait(170);
      }
      await tk.wait(700);
    },
  },
};
