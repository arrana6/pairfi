import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Asset",
  description: "DEXOMO quote asset. Missing figures stay missing.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
