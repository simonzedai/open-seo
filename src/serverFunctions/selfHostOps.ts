import { createServerFn } from "@tanstack/react-start";
import { SelfHostOpsService } from "@/server/features/selfhost-ops/SelfHostOpsService";
import {
  isEveryAppServerAuthMode,
  isHostedServerAuthMode,
} from "@/server/lib/runtime-env";
import { requireAuthenticatedContext } from "@/serverFunctions/middleware";

// Hosted and Every App deployments are updated and backed up by their
// operators, so only self-hosts get these notices.
export const getSelfHostOpsStatus = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(async () => {
    if (
      (await isHostedServerAuthMode()) ||
      (await isEveryAppServerAuthMode())
    ) {
      return null;
    }
    return SelfHostOpsService.getStatus();
  });
