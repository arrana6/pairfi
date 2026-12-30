import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Discovery asset",
  description: "Indexed Discovery token. Price and markets stay omitted when the index has none.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
