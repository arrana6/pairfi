import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Discovery",
  description: "Robinhood Chain Discovery screener. Indexed historical data, not verified live liquidity.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
