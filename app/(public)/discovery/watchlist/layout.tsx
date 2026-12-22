import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Watchlist",
  description: "Browser-local Discovery watchlist. Saved pools stay in this browser.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
