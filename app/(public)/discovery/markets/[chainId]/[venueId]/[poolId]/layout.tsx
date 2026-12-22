import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Discovery market",
  description: "Indexed Discovery market workspace. Figures stay unavailable when the index has none.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
