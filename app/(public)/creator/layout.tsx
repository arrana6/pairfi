import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Creator",
  description: "DEXOMO creator tools. This page does not invent launch figures.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
