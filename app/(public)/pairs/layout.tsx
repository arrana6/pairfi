import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pairs",
  description: "DEXOMO native pair directory. Missing figures stay missing.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
