import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ToxicLinksService } from "@/server/features/portfolio/ToxicLinksService";
import { AppError } from "@/server/lib/errors";
import {
  isEveryAppServerAuthMode,
  isHostedServerAuthMode,
} from "@/server/lib/runtime-env";
import { requireProjectContext } from "@/serverFunctions/middleware";

// Calls DataForSEO directly, outside the hosted credit meter, so it is limited
// to self-hosts, which pay DataForSEO themselves.
async function siteDomain(project: { domain: string | null }) {
  if ((await isHostedServerAuthMode()) || (await isEveryAppServerAuthMode()))
    throw new AppError("FORBIDDEN");
  if (!project.domain)
    throw new AppError("VALIDATION_ERROR", "Add your website first.");
  return project.domain;
}

/** The last toxic-links check and the disavow list; `refresh` runs a new, paid check. */
export const getToxicLinks = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(z.object({ projectId: z.string().min(1), refresh: z.boolean() }))
  .handler(async ({ context, data }) => {
    const project: { domain: string | null } = context.project;
    return ToxicLinksService.get(await siteDomain(project), data.refresh);
  });

/** Replace the site's disavow list with these domains. */
export const saveDisavowList = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(
    z.object({
      projectId: z.string().min(1),
      domains: z.array(z.string().trim().min(1).max(253)).max(5000),
    }),
  )
  .handler(async ({ context, data }) => {
    const project: { domain: string | null } = context.project;
    return ToxicLinksService.saveDisavow(
      await siteDomain(project),
      data.domains,
    );
  });
