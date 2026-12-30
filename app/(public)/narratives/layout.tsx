import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Narratives",
  description: "DEXOMO narrative research. Missing figures stay unavailable.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
