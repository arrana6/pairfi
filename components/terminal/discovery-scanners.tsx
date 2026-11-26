"use client";

import Link from "next/link";
import { AGENT_TEMPLATES } from "@/lib/agents/definitions/templates";

const SCANNER_IDS = ["new-launch-hunter", "pair-hunter", "rwa-scout"] as const;

/**
 * Market-wide scanners live on Discovery.
 * They configure existing agent templates. This panel does not start a worker or scan.
 */
export function DiscoveryScanners() {
  const scanners = AGENT_TEMPLATES.filter((template) => (SCANNER_IDS as readonly string[]).includes(template.id));
  return (
    <section id="market-scanners" className="border border-pf-line bg-pf-ink-1 px-3 py-2" aria-label="Market-wide scanners" data-discovery-scanners="true">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="pf-t-sm m-0 font-semibold text-pf-fg-1">Market scanners</h2>
        <Link href="/agents" className="pf-t-xs text-pf-fg-3 underline-offset-2 hover:text-pf-fg-1 hover:underline">
          Agent configurations
        </Link>
      </div>
      <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">
        New Launch Hunter, Pair Hunter, and RWA Scout scan the market. They are not attached to the token chart. Nothing here is running until you save a configuration.
      </p>
      <ul className="mt-2 grid gap-2 sm:grid-cols-3">
        {scanners.map((scanner) => (
          <li key={scanner.id} className="min-w-0 border border-pf-line px-2 py-2">
            <p className="pf-t-sm m-0 font-medium text-pf-fg-1">{scanner.title}</p>
            <p className="pf-t-xs m-0 mt-1 text-pf-fg-3">{scanner.description}</p>
            <Link
              href={`/agents/create?template=${encodeURIComponent(scanner.id)}`}
              className="pf-t-xs mt-2 inline-block text-pf-accent underline-offset-2 hover:underline"
            >
              Configure {scanner.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
