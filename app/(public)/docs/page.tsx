import type { Metadata } from "next";
import { PublicDocs } from "@/components/public-docs";
export const metadata: Metadata = { title: "Docs" };
export default function DocsPage() { return <PublicDocs />; }
