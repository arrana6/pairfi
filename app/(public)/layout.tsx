import { SiteHeader, MobileNav } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="content" className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 overflow-x-hidden px-4 py-6">{children}</main>
      <SiteFooter />
      <MobileNav />
    </>
  );
}
