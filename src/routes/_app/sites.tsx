import { createFileRoute } from "@tanstack/react-router";
import { AllSitesPage } from "@/client/features/portfolio/AllSitesPage";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/sites")({
  head: () => pageHead("All sites"),
  component: AllSitesPage,
});
