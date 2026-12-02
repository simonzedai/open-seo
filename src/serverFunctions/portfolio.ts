import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PortfolioService } from "@/server/features/portfolio/PortfolioService";
import { VisibilityHistoryService } from "@/server/features/portfolio/VisibilityHistoryService";
import { AppError } from "@/server/lib/errors";
import {
  isEveryAppServerAuthMode,
  isHostedServerAuthMode,
} from "@/server/lib/runtime-env";
import {
  requireAuthenticatedContext,
  requireProjectContext,
} from "@/serverFunctions/middleware";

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

/**
 * Monthly visibility of a site and its competitors, and its backlink growth.
 * Calls DataForSEO directly, outside the hosted credit meter, so it is limited
 * to self-hosts, which pay DataForSEO themselves.
 */
export const getVisibilityHistory = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(z.object({ projectId: z.string().min(1) }))
  .handler(async ({ context }) => {
    if ((await isHostedServerAuthMode()) || (await isEveryAppServerAuthMode()))
      throw new AppError("FORBIDDEN");
    const { project } = context;
    if (!project.domain)
      throw new AppError("VALIDATION_ERROR", "Add your website first.");
    return VisibilityHistoryService.getHistory({
      id: project.id,
      domain: project.domain,
      locationCode: project.locationCode,
      languageCode: project.languageCode,
    });
  });
