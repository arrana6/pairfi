import type { MetadataRoute } from "next";
import { BRAND_DESCRIPTION, BRAND_NAME, BRAND_THEME_COLOR } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND_NAME,
    short_name: BRAND_NAME,
    description: BRAND_DESCRIPTION,
    start_url: "/",
    display: "standalone",
    background_color: BRAND_THEME_COLOR,
    theme_color: BRAND_THEME_COLOR,
    icons: [
      { src: "/dexomo-icon-mono.png", sizes: "180x180", type: "image/png", purpose: "any" },
      { src: "/apple-touch-icon-mono.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
