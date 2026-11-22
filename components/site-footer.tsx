import Link from "next/link";
import { Logo } from "@/components/logo";
import { TERMINAL_HOME_HREF } from "@/components/terminal-ui/market-source";

export function SiteFooter() {
  return (
    <footer className="pf-terminal pf-chrome mt-16 border-t border-pf-line pb-20 lg:pb-8">
      <div className="mx-auto grid max-w-[var(--pf-shell-max)] gap-8 px-4 py-10 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="pf-t-sm mt-3 max-w-sm text-pf-fg-3">
            Browse markets in Terminal. Launch, pair building, and PairFi trading stay in Markets.
          </p>
        </div>
        <FooterCol title="Protocol" links={[["Terminal", TERMINAL_HOME_HREF], ["Agents", "/agents"], ["Markets", "/markets"], ["Launch", "/launch"], ["Portfolio", "/portfolio"], ["Docs", "/docs"]]} />
        <FooterCol title="Learn" links={[["What is PairFi?", "/docs"], ["Bonding curves", "/docs#bonding-curves"], ["Graduation", "/docs#graduation"], ["Risks", "/docs#risks"]]} />
      </div>
      <div className="pf-t-xs mx-auto max-w-[var(--pf-shell-max)] space-y-2 px-4 text-pf-fg-3">
        <p>
          Terminal lists Robinhood Chain markets that PairFi has indexed. It is read-only and does not claim to cover the whole chain.
          PairFi-native markets and launches are a separate product on a separate chain.
        </p>
        <p>
          Stock Tokens are issued by third parties and provide economic exposure to underlying securities; PairFi does not issue
          Stock Tokens or any quote asset. Availability and trading of certain assets may be restricted by jurisdiction. Quote
          asset prices and market conditions may change. Nothing on this site is financial advice or a promise of returns.
        </p>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="pf-t-micro font-medium uppercase tracking-[0.12em] text-pf-fg-3">{title}</p>
      <ul className="mt-3 space-y-2 text-sm">
        {links.map(([label, href]) => (
          <li key={href}>
            <Link href={href} className="text-pf-fg-2 hover:text-pf-fg-1">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
