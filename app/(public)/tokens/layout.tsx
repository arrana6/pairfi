import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Tokens",
  description: "DEXOMO native token directory. Missing figures stay missing.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
