import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Portfolio",
  description: "DEXOMO wallet holdings and activity. Missing prices stay unavailable.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
