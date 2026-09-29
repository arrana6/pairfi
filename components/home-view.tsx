"use client";

import Link from "next/link";
import { ArrowLeftRight, LineChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HomePairIdeas } from "@/components/agents/live/home-pair-ideas";
import { HomeMarkets } from "@/components/home-markets";
import { BRAND } from "@/lib/product/catalog";

export function HomeView() {
  return (
    <div className="space-y-8">
      <section className="relative overflow-hidden rounded-lg border bg-grid px-5 py-8 md:px-8 md:py-10">
        <p className="kicker text-primary">PairFi</p>
        <h1 className="mt-2 max-w-3xl text-3xl font-semibold leading-tight tracking-tight md:text-5xl">{titleCase(BRAND.line)}</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground md:text-base">
          Launch and trade PairFi-native markets on Robinhood Chain.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/launch">
              <ArrowLeftRight className="size-4" /> Launch Token
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/markets">
              <LineChart className="size-4" /> Explore Markets
            </Link>
          </Button>
        </div>
      </section>
      <HomeMarkets />
      <HomePairIdeas />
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
