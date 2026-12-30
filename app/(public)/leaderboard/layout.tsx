import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Leaderboard",
  description: "DEXOMO leaderboard. Rankings use indexed records only.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
