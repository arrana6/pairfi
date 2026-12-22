import Link from "next/link";
import { Logo } from "@/components/logo";
import { PRESERVED_ROUTES, SHELL_NAV } from "@/lib/product/shell-nav";

export function SiteFooter() {
  const protocol = [
    ...SHELL_NAV.map((item) => [item.label, item.href] as [string, string]),
    ...PRESERVED_ROUTES.filter((route) => route.href === "/docs").map((route) => [route.label, route.href] as [string, string]),
  ];
  return (
    <footer className="pf-terminal pf-chrome mt-8 border-t border-pf-line pb-[calc(3.25rem+env(safe-area-inset-bottom)+1.5rem)] lg:pb-6">
      <div className="mx-auto grid max-w-[var(--pf-shell-max)] gap-6 px-4 py-6 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="pf-t-sm mt-3 max-w-sm text-pf-fg-3">
            Terminal reads indexed Robinhood Chain data. Launchpad on this shell does not deploy a token.
          </p>
        </div>
        <FooterCol title="Protocol" links={protocol} />
        <FooterCol title="Learn" links={[["What is DEXOMO?", "/docs"], ["Bonding curves", "/docs#bonding-curves"], ["Graduation", "/docs#graduation"], ["Risks", "/docs#risks"]]} />
      </div>
      <div className="pf-t-xs mx-auto max-w-[var(--pf-shell-max)] space-y-2 px-4 text-pf-fg-3">
        <p>
          Indexed Robinhood Chain markets only. Read-only. DEXOMO does not claim to cover the whole chain. Native launches use a separate chain.
        </p>
        <p>
          Stock Tokens are issued by third parties and provide economic exposure to underlying securities; DEXOMO does not issue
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
      <ul className="mt-3 space-y-2 pf-t-sm">
        {links.map(([label, href]) => (
          <li key={href}>
            <Link href={href} className="text-pf-fg-2 hover:text-pf-fg-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
