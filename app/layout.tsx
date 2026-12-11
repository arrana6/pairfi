import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { BRAND_DESCRIPTION, BRAND_NAME, BRAND_THEME_COLOR, BRAND_TITLE } from "@/lib/brand";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: BRAND_TITLE, template: `%s · ${BRAND_NAME}` },
  description: BRAND_DESCRIPTION,
  applicationName: BRAND_NAME,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/dexomo-icon-mono.png", sizes: "180x180", type: "image/png" },
    ],
    apple: "/apple-touch-icon-mono.png",
  },
  openGraph: {
    title: BRAND_TITLE,
    description: BRAND_DESCRIPTION,
    siteName: BRAND_NAME,
    images: [{ url: "/dexomo-icon-mono.png", width: 180, height: 180, alt: BRAND_NAME }],
  },
  twitter: { card: "summary", title: BRAND_TITLE, description: BRAND_DESCRIPTION, images: ["/dexomo-icon-mono.png"] },
};

export const viewport: Viewport = { themeColor: BRAND_THEME_COLOR, width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`} style={{ fontFamily: "var(--font-geist-sans)" }}>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
