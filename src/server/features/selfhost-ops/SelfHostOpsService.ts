import { env } from "cloudflare:workers";
import { z } from "zod";
import { version as runningVersion } from "../../../../package.json";

// Self-host operator notices: a newer OpenSEO release, and a database backup
// that stopped running. Both live in the app KV so the deploy stack needs no
// new bindings.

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

const upstreamPackageSchema = z.object({ version: z.string() });
const lastBackupSchema = z.object({ at: z.iso.datetime() });

type SelfHostOpsStatus = {
  currentVersion: string;
  /** Set only when upstream has a newer release than the running one. */
  newerVersion: string | null;
  /** Set only when the last recorded backup is overdue. */
  overdueBackupAt: string | null;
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

async function getOverdueBackupAt(now: number): Promise<string | null> {
  const raw = await env.KV.get(LAST_BACKUP_KEY);
  if (raw === null) return null;
  const parsed = lastBackupSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) return null;
  const at = parsed.data.at;
  return now - Date.parse(at) > BACKUP_OVERDUE_MS ? at : null;
}

export const SelfHostOpsService = {
  async getStatus(now = Date.now()): Promise<SelfHostOpsStatus> {
    const [latest, overdueBackupAt] = await Promise.all([
      getLatestVersion(),
      getOverdueBackupAt(now),
    ]);
    return {
      currentVersion: runningVersion,
      newerVersion:
        latest && isNewerVersion(latest, runningVersion) ? latest : null,
      overdueBackupAt,
    };
  },
};
