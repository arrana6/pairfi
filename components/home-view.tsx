"use client";

import Link from "next/link";
import { ArrowLeftRight, LineChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HomeMarkets } from "@/components/home-markets";
import { BRAND } from "@/lib/product/catalog";

export function HomeView() {

  return (
    <div className="space-y-14">
      <section className="relative overflow-hidden rounded-lg border bg-grid px-6 py-14 md:px-12 md:py-20">
        <p className="kicker text-primary">{BRAND.name}</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-[1.05] tracking-tight md:text-6xl">{titleCase(BRAND.line)}</h1>
        <p className="mt-4 text-sm font-medium uppercase tracking-[0.18em] text-muted-foreground">{BRAND.thesis}</p>
        <p className="mt-5 max-w-2xl text-base text-muted-foreground md:text-lg">
          Launch a PairFi token. Buy and sell on the bonding curve. The same token continues after graduation.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/launch">
              <ArrowLeftRight className="size-4" /> Launch a token
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/markets">
              <LineChart className="size-4" /> Explore markets
            </Link>
          </Button>
        </div>

      </section>

      <HomeMarkets />


    </div>
  );
}

function titleCase(line: string) {
  return line
    .toLowerCase()
    .split(". ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(". ");
}
