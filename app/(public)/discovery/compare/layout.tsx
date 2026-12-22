import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Compare markets",
  description: "Compare indexed Discovery markets. Missing figures stay unavailable.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
