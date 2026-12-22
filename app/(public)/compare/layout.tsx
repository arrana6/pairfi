import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Compare",
  description: "Compare DEXOMO markets. Missing figures stay unavailable.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
