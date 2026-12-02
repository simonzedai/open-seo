import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  GapService,
  MAX_GAP_COMPETITORS,
} from "@/server/features/portfolio/GapService";
import { AppError } from "@/server/lib/errors";
import {
  isEveryAppServerAuthMode,
  isHostedServerAuthMode,
} from "@/server/lib/runtime-env";
import { requireProjectContext } from "@/serverFunctions/middleware";

type Project = {
  id: string;
  domain: string | null;
  locationCode: number;
  languageCode: string;
};

// The gap calls DataForSEO directly, outside the hosted credit meter, so it is
// limited to self-hosts, which pay DataForSEO themselves.
async function assertSelfHost() {
  if ((await isHostedServerAuthMode()) || (await isEveryAppServerAuthMode()))
    throw new AppError("FORBIDDEN");
}

/**
 * The project's competitors, and when each was last compared; null until the
 * project has a website. Free.
 */
export const getGapCompetitors = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(z.object({ projectId: z.string().min(1) }))
  .handler(async ({ context }) => {
    await assertSelfHost();
    const project: Project = context.project;
    return project.domain
      ? GapService.listCompetitors({ ...project, domain: project.domain })
      : null;
  });

/** Keyword and backlink gap against up to three competitors. Paid. */
export const getCompetitorGap = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    z.object({
      projectId: z.string().min(1),
      competitors: z.array(z.string().min(1)).min(1).max(MAX_GAP_COMPETITORS),
    }),
  )
  .handler(async ({ context, data }) => {
    await assertSelfHost();
    const project: Project = context.project;
    if (!project.domain)
      throw new AppError("VALIDATION_ERROR", "Add your website first.");
    return GapService.compare(
      { ...project, domain: project.domain },
      data.competitors,
    );
  });

/** Sites ranking beside the project's site that it doesn't list yet. Paid. */
export const suggestGapCompetitors = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(z.object({ projectId: z.string().min(1) }))
  .handler(async ({ context }) => {
    await assertSelfHost();
    const project: Project = context.project;
    if (!project.domain)
      throw new AppError("VALIDATION_ERROR", "Add your website first.");
    return GapService.suggestCompetitors({
      ...project,
      domain: project.domain,
    });
  });
