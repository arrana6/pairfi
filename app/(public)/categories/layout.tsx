import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Categories",
  description: "DEXOMO market categories. Missing figures stay unavailable.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
