import { HomeView } from "@/components/home-view";
import { serviceStats } from "@/lib/data/service";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initial: Awaited<ReturnType<typeof serviceStats>> | undefined;
  try {
    initial = await serviceStats();
  } catch {
    initial = undefined;
  }
  return <HomeView initial={initial} />;
}
