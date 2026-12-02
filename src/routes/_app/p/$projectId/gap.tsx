import { createFileRoute } from "@tanstack/react-router";
import { CompetitorGapPage } from "@/client/features/portfolio/CompetitorGapPage";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/p/$projectId/gap")({
  head: () => pageHead("Competitor Gap"),
  component: GapRoute,
});

function GapRoute() {
  const { projectId } = Route.useParams();
  return <CompetitorGapPage projectId={projectId} />;
}
