import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pair",
  description: "DEXOMO pair page. Trading stays locked unless this market and preview allow it.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
