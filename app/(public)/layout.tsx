import { SiteHeader, MobileNav } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 px-4 py-6">{children}</main>
      <SiteFooter />
      <MobileNav />
    </>
  );
}
