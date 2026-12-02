import { createServerFn } from "@tanstack/react-start";
import { getAuthMode } from "@/lib/auth-mode";
import { SelfHostOpsService } from "@/server/features/selfhost-ops/SelfHostOpsService";
import { AppError } from "@/server/lib/errors";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import { requireAuthenticatedContext } from "@/serverFunctions/middleware";

// Hosted and Every App deployments are updated and backed up by their
// operators, so only self-hosts get these notices.
async function isSelfHost() {
  const mode = getAuthMode(await getOptionalEnvValue("AUTH_MODE"));
  return mode !== "hosted" && mode !== "everyapp";
}

// In password mode any invited teammate is signed in; behind Cloudflare Access
// (or local no-auth) only the operator is, so only they may deploy.
async function isOperatorOnlyMode() {
  const mode = getAuthMode(await getOptionalEnvValue("AUTH_MODE"));
  return mode === "cloudflare_access" || mode === "local_noauth";
}

export const getSelfHostOpsStatus = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(async () => {
    if (!(await isSelfHost())) return null;
    const status = await SelfHostOpsService.getStatus();
    return {
      ...status,
      canStartUpdate: status.canStartUpdate && (await isOperatorOnlyMode()),
    };
  });

export const startSelfHostUpdate = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .handler(async () => {
    if (!(await isOperatorOnlyMode())) throw new AppError("FORBIDDEN");
    await SelfHostOpsService.startUpdate();
  });
