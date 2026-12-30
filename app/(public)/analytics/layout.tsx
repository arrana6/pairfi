import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Analytics",
  description: "DEXOMO analytics. Coverage gaps stay labeled.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
