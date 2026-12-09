import Link from "next/link";
import { Logo } from "@/components/logo";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t pb-20 lg:pb-8">
      <div className="mx-auto grid max-w-[1400px] gap-8 px-4 py-10 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-3 max-w-sm text-sm text-muted-foreground">
            Any asset. Any pair. Any market. PairFi is a universal-pairing market creation protocol: creators choose a
            verified quote asset, the protocol creates the market, and the pair becomes discoverable and analyzable.
          </p>
        </div>
        <FooterCol title="Protocol" links={[["Markets", "/markets"], ["Manual trading", "/markets"], ["Trading Agent", "/trading-agent"], ["Auto Pilot", "/auto-pilot"], ["Launch", "/launch"], ["Quote assets", "/pairs"], ["Analytics", "/analytics"]]} />
        <FooterCol title="Learn" links={[["What is PairFi?", "/docs"], ["Bonding curves", "/docs#bonding-curves"], ["Graduation", "/docs#graduation"], ["Risks", "/docs#risks"]]} />
        <FooterCol title="Developers" links={[["Smart contracts", "/docs#contracts"], ["API", "/docs#api"], ["Fees", "/docs#fees"]]} />
      </div>
      <div className="mx-auto max-w-[1400px] px-4 text-[11px] leading-relaxed text-muted-foreground">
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
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{title}</p>
      <ul className="mt-3 space-y-2 text-sm">
        {links.map(([label, href]) => (
          <li key={label}>
            <Link href={href} className="text-foreground/80 hover:text-foreground">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
