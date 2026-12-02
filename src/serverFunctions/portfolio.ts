import { createServerFn } from "@tanstack/react-start";
import { PortfolioService } from "@/server/features/portfolio/PortfolioService";
import { requireAuthenticatedContext } from "@/serverFunctions/middleware";

/** Headline numbers for every project the caller can open. Uses no credits. */
export const getPortfolioOverview = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    PortfolioService.getOverview({
      organizationId: context.organizationId,
      userId: context.userId,
      role: context.role,
    }),
  );
