import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { Nav } from "./components/shell/Nav";
import { useScroller } from "./components/shell/useScroller";
import { WalletPanel } from "./components/wallet/WalletPanel";
import { type Activity, emptySession, loadSession, saveSession, type Session } from "./lib/session";
import type { RoleWallet } from "./lib/wallets";
import { demoWallet } from "./lib/wallets";
import { Check } from "./screens/Check";
import { Demo, type DemoMode } from "./screens/Demo";
import { Home } from "./screens/Home";
import { Phone } from "./screens/Phone";
import { Try } from "./screens/Try";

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

export type Page = "home" | "demo" | "try" | "phone" | "check";
export type Route = { page: Page; sub?: string };

/** The sections, top to bottom: one long page. */
export const PAGES: readonly Page[] = ["home", "demo", "try", "phone", "check"];
const LABELS: Record<Page, string> = { home: "Seedproof", demo: "Demo", try: "Try it yourself", phone: "Phone", check: "Check" };

/** Old links (#start, #company, #farmer, #lots) still land in the right place. */
const LEGACY: Record<string, Route> = {
  start: { page: "home" },
  company: { page: "try", sub: "company" },
  farmer: { page: "try", sub: "farmer" },
  lots: { page: "check" },
};

export function parseRoute(hash: string): Route {
  const [first = "", sub] = hash.replace(/^#\/?/, "").split("/");
  if (Object.hasOwn(LEGACY, first)) return LEGACY[first];
  if ((PAGES as readonly string[]).includes(first)) return { page: first as Page, sub: sub || undefined };
  return { page: "home" };
}

/** A link inside the page (#try/farmer, #demo/live): the hashchange handler glides there. */
const go = (path: string) => {
  location.hash = path;
};

// Kept as loaded: the address bar may follow the scroll before the first jump reads it.
const initialHash = location.hash;
const initialRoute = parseRoute(initialHash);

export function App() {
  const [session, setSession] = useState<Session>(() => loadSession(localStorage));
  const [wallets, setWallets] = useState<RoleWallets>({});
  const [restoreError, setRestoreError] = useState<string>();
  const [balanceKey, setBalanceKey] = useState(0);
  const [labelForFarmer, setLabelForFarmer] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  const [demoMode, setDemoMode] = useState<DemoMode>(initialRoute.page === "demo" && initialRoute.sub === "live" ? "live" : "replay");
  const [role, setRole] = useState<Role>(initialRoute.sub === "farmer" ? "farmer" : "company");
  const scroller = useScroller(PAGES, initialRoute.page);
  const { scrollToPage, current } = scroller;

  useEffect(() => saveSession(localStorage, session), [session]);

  // A link to a section (or a part of one) sets what it names, then glides there.
  const apply = useCallback(
    (hash: string, immediate = false) => {
      const route = parseRoute(hash);
      if (route.page === "demo" && (route.sub === "live" || route.sub === "replay")) setDemoMode(route.sub);
      if (route.page === "try" && (route.sub === "company" || route.sub === "farmer")) setRole(route.sub);
      scrollToPage(route.page, { immediate });
    },
    [scrollToPage],
  );
  useEffect(() => {
    const onNav = () => apply(location.hash);
    addEventListener("hashchange", onNav);
    addEventListener("popstate", onNav);
    // A shared link opens on its section once the sheets above it have their size.
    const first = requestAnimationFrame(() => requestAnimationFrame(() => initialRoute.page !== "home" && apply(initialHash, true)));
    return () => {
      cancelAnimationFrame(first);
      removeEventListener("hashchange", onNav);
      removeEventListener("popstate", onNav);
    };
  }, [apply]);

  // The address bar follows the scroll, without adding history entries.
  const shown = useRef(initialRoute.page);
  useEffect(() => {
    if (current === shown.current) return;
    shown.current = current;
    const sub = current === "try" ? `/${role}` : current === "demo" && demoMode === "live" ? "/live" : "";
    history.replaceState(null, "", current === "home" ? location.pathname + location.search : `#${current}${sub}`);
  }, [current, role, demoMode]);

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

  // The page behind the wallet dialog must not glide.
  const { setPaused } = scroller;
  useEffect(() => setPaused(panelOpen), [panelOpen, setPaused]);

  const update = useCallback((fn: (s: Session) => Session) => setSession(fn), []);
  const addActivity = useCallback((a: Activity) => setSession((s) => ({ ...s, activity: [...s.activity, a] })), []);
  const changed = useCallback(() => setBalanceKey((k) => k + 1), []);
  const addWallets = useCallback((w: RoleWallets) => setWallets((old) => ({ ...old, ...w })), []);

  const reset = () => {
    if (!confirm("Forget the demo wallets, batches and labels in this browser? Test funds in the demo wallets are left behind.")) return;
    setSession(emptySession());
    setWallets({});
    go("try/company");
  };

  const openPanel = () => {
    scrollToPage("try");
    setPanelOpen(true);
  };

  // A browser wallet for one role opens that role and closes the panel. The
  // demo pair arrives before funding: the panel stays open to show the tap's
  // progress, and closes itself when done.
  const onPanelWallets = (w: RoleWallets) => {
    addWallets(w);
    const roles = Object.keys(w) as Role[];
    if (roles.length !== 1) return;
    setRole(roles[0]);
    setPanelOpen(false);
  };

  const props: ScreenProps = { wallets, session, update, addActivity, changed };
  const screens: Record<Page, (inView: boolean) => ReactNode> = {
    home: () => <Home />,
    demo: (inView) => <Demo {...props} mode={demoMode} inView={inView} onWallets={addWallets} />,
    try: () => (
      <>
        {restoreError && (
          <p className="status status--error" role="alert">
            {restoreError}
          </p>
        )}
        <Try
          {...props}
          role={role}
          onRole={(r) => go(`try/${r}`)}
          onConnect={() => setPanelOpen(true)}
          onReset={reset}
          refreshKey={balanceKey}
          labelForFarmer={labelForFarmer}
          onGiveLabel={(label) => {
            setLabelForFarmer(label);
            go("try/farmer");
          }}
        />
      </>
    ),
    phone: (inView) => <Phone inView={inView} />,
    check: () => <Check farmerAddress={wallets.farmer?.address} />,
  };

  return (
    <>
      <Nav page={current} wallets={wallets} onConnect={openPanel} onGo={scrollToPage} />
      <main id="main">
        {PAGES.map((page, i) => {
          const view = scroller.views[page];
          return (
            // Sheets are direct children of <main>: a sticky sheet can only stick inside its parent.
            <Fragment key={page}>
              <div className="sheet-mark" ref={scroller.markRef(page)} aria-hidden="true" />
              <section
                id={`sheet-${page}`}
                ref={scroller.sheetRef(page)}
                className={`sheet sheet--${page}${i > 0 ? " sheet--over" : ""}`}
                aria-label={LABELS[page]}
              >
                <div className="page">{view.mounted ? screens[page](view.inView) : <div className="sheet__waiting" />}</div>
                <div className="sheet__shade" ref={scroller.shadeRef(page)} aria-hidden="true" />
              </section>
            </Fragment>
          );
        })}
      </main>
      <footer className="colophon page">
        <p>
          A hackathon demo on Cardano preprod. Wallets made here are test wallets: their words are kept in this browser only.
          Nothing here is real money.
        </p>
      </footer>
      <WalletPanel {...props} open={panelOpen} onClose={() => setPanelOpen(false)} onWallets={onPanelWallets} />
    </>
  );
}
