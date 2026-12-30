import type { Metadata } from "next";
import { HomeView } from "@/components/home-view";
import { BRAND_DESCRIPTION, BRAND_TITLE } from "@/lib/brand";

export const metadata: Metadata = {
  title: { absolute: BRAND_TITLE },
  description: BRAND_DESCRIPTION,
};

export default function HomePage() { return <HomeView />; }
