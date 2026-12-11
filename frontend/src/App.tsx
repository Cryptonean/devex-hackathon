import { useCallback, useEffect, useState } from "react";

import { Wallets } from "./components/Wallets";
import { type Activity, emptySession, loadSession, saveSession, type Session } from "./lib/session";
import type { RoleWallet } from "./lib/wallets";
import { demoWallet } from "./lib/wallets";
import { Autoplay } from "./screens/Autoplay";
import { Company } from "./screens/Company";
import { Farmer } from "./screens/Farmer";
import { Lots } from "./screens/Lots";
import { Phone } from "./screens/Phone";
import { Start } from "./screens/Start";

export type Role = "company" | "farmer";
export type RoleWallets = Partial<Record<Role, RoleWallet>>;
export type ScreenProps = {
  wallets: RoleWallets;
  session: Session;
  update: (fn: (s: Session) => Session) => void;
  addActivity: (a: Activity) => void;
  /** Bump to make wallet balances reload. */
  changed: () => void;
};

const TABS = [
  { id: "start", label: "Start" },
  { id: "demo", label: "Watch the demo" },
  { id: "company", label: "Seed company", n: 1 },
  { id: "farmer", label: "Farmer", n: 2 },
  { id: "lots", label: "Seed lots" },
  { id: "phone", label: "Phone" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const tabFromHash = (): Tab => {
  const id = location.hash.replace(/^#\/?/, "");
  return TABS.some((t) => t.id === id) ? (id as Tab) : "start";
};

export function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [session, setSession] = useState<Session>(() => loadSession(localStorage));
  const [wallets, setWallets] = useState<RoleWallets>({});
  const [restoreError, setRestoreError] = useState<string>();
  const [balanceKey, setBalanceKey] = useState(0);
  const [labelForFarmer, setLabelForFarmer] = useState("");

  useEffect(() => saveSession(localStorage, session), [session]);
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  // After a refresh, bring the demo wallets back from their saved words.
  useEffect(() => {
    const demo = session.demo;
    if (!demo || wallets.company || wallets.farmer) return;
    Promise.all([demoWallet(demo.company, "Demo seed company"), demoWallet(demo.farmer, "Demo farmer")])
      .then(([company, farmer]) => setWallets((w) => ({ company: w.company ?? company, farmer: w.farmer ?? farmer })))
      .catch((e: unknown) => setRestoreError(`Could not restore the demo wallets: ${String(e)}`));
    // Only on first load: later changes come through setWallets directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = useCallback((fn: (s: Session) => Session) => setSession(fn), []);
  const addActivity = useCallback(
    (a: Activity) => setSession((s) => ({ ...s, activity: [...s.activity, a] })),
    [],
  );
  const changed = useCallback(() => setBalanceKey((k) => k + 1), []);
  const go = (t: Tab) => {
    location.hash = t;
    setTab(t);
  };
  const reset = () => {
    if (!confirm("Forget the demo wallets, batches and labels in this browser? Test funds in the demo wallets are left behind.")) return;
    setSession(emptySession());
    setWallets({});
    go("start");
  };

  const props: ScreenProps = { wallets, session, update, addActivity, changed };
  return (
    <>
      <header className="masthead">
        <div className="masthead__inner">
          <p className="wordmark">
            Seed<span>proof</span>
          </p>
          <p className="masthead__tag">Crop cover that comes with the seed bag</p>
          <span className="netmark">Cardano preprod · test funds only</span>
        </div>
        <nav className="tabs" aria-label="Journey">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} className="tab" aria-current={tab === t.id ? "page" : undefined}>
              {"n" in t && <span className="tab__n">{t.n}</span>}
              {t.label}
            </a>
          ))}
        </nav>
      </header>
      <Wallets wallets={wallets} refreshKey={balanceKey} onReset={session.demo || wallets.company || wallets.farmer ? reset : undefined} />
      {restoreError && (
        <p className="status status--error page" role="alert">
          {restoreError}
        </p>
      )}
      <main className="page" id="main">
        {tab === "start" && (
          <Start
            {...props}
            onWallets={(w) => setWallets((old) => ({ ...old, ...w }))}
            onDone={() => go("company")}
          />
        )}
        {tab === "demo" && <Autoplay {...props} onWallets={(w) => setWallets((old) => ({ ...old, ...w }))} />}
        {tab === "company" && (
          <Company
            {...props}
            onGiveLabel={(label) => {
              setLabelForFarmer(label);
              go("farmer");
            }}
          />
        )}
        {tab === "farmer" && <Farmer {...props} initialLabel={labelForFarmer} />}
        {tab === "lots" && <Lots />}
        {tab === "phone" && <Phone />}
      </main>
      <footer className="colophon page">
        <p>
          A hackathon demo on Cardano preprod. Wallets made here are test wallets: their words are kept in this browser
          only. Nothing here is real money.
        </p>
      </footer>
    </>
  );
}
