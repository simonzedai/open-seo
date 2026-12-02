import { createFileRoute } from "@tanstack/react-router";
import { ToxicLinksPage } from "@/client/features/portfolio/ToxicLinksPage";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/p/$projectId/toxic-links")({
  head: () => pageHead("Toxic Links"),
  component: ToxicLinksRoute,
});

function ToxicLinksRoute() {
  const { projectId } = Route.useParams();
  return <ToxicLinksPage key={projectId} projectId={projectId} />;
}
