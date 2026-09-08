import { HomeView } from "@/components/home-view";
import { getHomeStats } from "@/lib/api/stats";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initial: Awaited<ReturnType<typeof getHomeStats>> | undefined;
  try {
    initial = await getHomeStats();
  } catch {
    initial = undefined;
  }
  return <HomeView initial={initial} />;
}
