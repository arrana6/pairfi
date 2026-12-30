import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Token",
  description: "DEXOMO token page. Missing figures stay missing.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
