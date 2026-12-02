import { env } from "cloudflare:workers";
import { z } from "zod";
import { version as runningVersion } from "../../../../package.json";
import { AppError } from "@/server/lib/errors";

// Self-host operator notices: a newer OpenSEO release (with a button that
// starts .github/workflows/selfhost-update.yml), an update in progress or
// failed, and a database backup that stopped running. Everything lives in the
// app KV so the deploy stack needs no new bindings.

// Upstream bumps package.json only in release PRs, so main's version is the
// latest release.
const UPSTREAM_PACKAGE_URL =
  "https://raw.githubusercontent.com/every-app/open-seo/main/package.json";
const LATEST_VERSION_KEY = "selfhost-ops:latest-version";
const VERSION_CHECK_TTL_SECONDS = 6 * 60 * 60;
const FAILED_CHECK_TTL_SECONDS = 60 * 60;

// Written by .github/workflows/selfhost-backup.yml after each backup. Absent
// on deployments that don't run that workflow, which then get no notice.
const LAST_BACKUP_KEY = "selfhost-ops:last-backup";
// The workflow runs daily; a day and a half leaves room for a late run.
const BACKUP_OVERDUE_MS = 36 * 60 * 60 * 1000;

// Written by selfhost-update.yml as it runs; deleted when it succeeds.
const UPDATE_RUN_KEY = "selfhost-ops:update-run";
// A run that never reports back (a workflow that didn't start, a runner that
// died) would otherwise show as running forever. Runs take ~10 minutes.
const UPDATE_STALE_MS = 45 * 60 * 1000;
const UPDATE_WORKFLOW = "selfhost-update.yml";
// Fine-grained GitHub token with only Actions read/write on the fork, put in
// KV by the operator. Without it the banner has no update button.
const DISPATCH_TOKEN_KEY = "selfhost-ops:github-dispatch-token";

const upstreamPackageSchema = z.object({ version: z.string() });
const lastBackupSchema = z.object({
  at: z.iso.datetime(),
  repo: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .optional(),
});
const updateRunSchema = z.object({
  status: z.enum(["running", "failed"]),
  at: z.iso.datetime(),
  runUrl: z.url(),
  reason: z.string().optional(),
});

type UpdateRun = z.infer<typeof updateRunSchema>;

type SelfHostOpsStatus = {
  currentVersion: string;
  /** Set only when upstream has a newer release than the running one. */
  newerVersion: string | null;
  /** Set only when the last recorded backup is overdue. */
  overdueBackupAt: string | null;
  /** The update in progress, or the last one if it failed. */
  updateRun: UpdateRun | null;
  /** Whether this deployment can start selfhost-update.yml from the app. */
  canStartUpdate: boolean;
};

function isNewerVersion(candidate: string, current: string) {
  const a = candidate.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return diff > 0;
  }
  return false;
}

async function readKvJson<T>(key: string, schema: z.ZodType<T>) {
  const raw = await env.KV.get(key);
  if (raw === null) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function getLatestVersion(): Promise<string | null> {
  const cached = await env.KV.get(LATEST_VERSION_KEY);
  // "" marks a failed check, cached briefly so GitHub isn't hit per request.
  if (cached !== null) return cached || null;

  let latest = "";
  try {
    const response = await fetch(UPSTREAM_PACKAGE_URL, {
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      latest = upstreamPackageSchema.parse(await response.json()).version;
    }
  } catch (error) {
    console.warn("selfhost-ops: upstream version check failed", error);
  }
  await env.KV.put(LATEST_VERSION_KEY, latest, {
    expirationTtl: latest
      ? VERSION_CHECK_TTL_SECONDS
      : FAILED_CHECK_TTL_SECONDS,
  });
  return latest || null;
}

async function getUpdateRun(now: number): Promise<UpdateRun | null> {
  const run = await readKvJson(UPDATE_RUN_KEY, updateRunSchema);
  if (run?.status === "running" && now - Date.parse(run.at) > UPDATE_STALE_MS) {
    return {
      ...run,
      status: "failed",
      reason: "it stopped reporting progress",
    };
  }
  return run;
}

export const SelfHostOpsService = {
  async getStatus(now = Date.now()): Promise<SelfHostOpsStatus> {
    const [latest, backup, updateRun, dispatchToken] = await Promise.all([
      getLatestVersion(),
      readKvJson(LAST_BACKUP_KEY, lastBackupSchema),
      getUpdateRun(now),
      env.KV.get(DISPATCH_TOKEN_KEY),
    ]);
    return {
      currentVersion: runningVersion,
      newerVersion:
        latest && isNewerVersion(latest, runningVersion) ? latest : null,
      overdueBackupAt:
        backup && now - Date.parse(backup.at) > BACKUP_OVERDUE_MS
          ? backup.at
          : null,
      updateRun,
      canStartUpdate: Boolean(dispatchToken && backup?.repo),
    };
  },

  /** Starts selfhost-update.yml on the fork's main branch. */
  async startUpdate(now = Date.now()): Promise<void> {
    const [backup, updateRun, dispatchToken] = await Promise.all([
      readKvJson(LAST_BACKUP_KEY, lastBackupSchema),
      getUpdateRun(now),
      env.KV.get(DISPATCH_TOKEN_KEY),
    ]);
    const repo = backup?.repo;
    if (!dispatchToken || !repo) throw new AppError("NOT_FOUND");
    if (updateRun?.status === "running") return;

    const response = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${UPDATE_WORKFLOW}/dispatches`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${dispatchToken}`,
          "User-Agent": "openseo-selfhost",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ ref: "main" }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      console.error(
        "selfhost-ops: starting the update workflow failed",
        response.status,
        await response.text(),
      );
      throw new AppError("UPSTREAM_UNAVAILABLE");
    }

    // Shows the update as running at once; the workflow replaces this with
    // its own run's link as soon as it starts.
    const run: UpdateRun = {
      status: "running",
      at: new Date(now).toISOString(),
      runUrl: `https://github.com/${repo}/actions/workflows/${UPDATE_WORKFLOW}`,
    };
    await env.KV.put(UPDATE_RUN_KEY, JSON.stringify(run));
  },
};
