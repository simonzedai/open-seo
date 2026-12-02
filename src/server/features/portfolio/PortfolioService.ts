import { loadAiTrend } from "@/server/features/ai-visibility/services/aiVisibilityTrend";
import { DashboardService } from "@/server/features/dashboard/services/DashboardService";
import { Ga4ConnectionRepository } from "@/server/features/ga4/repositories/Ga4ConnectionRepository";
import { Ga4OrganicOverviewService } from "@/server/features/ga4/services/Ga4OrganicOverviewService";
import { GscConnectionRepository } from "@/server/features/gsc/repositories/GscConnectionRepository";
import { resolveDateRange } from "@/server/features/gsc/searchAnalytics";
import {
  buildDailyTrend,
  previousPeriod,
  sumSearchTotals,
} from "@/server/features/gsc/searchPerformanceReport";
import {
  GscNotConnectedError,
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import { LocalSeoRepository } from "@/server/features/local-seo/repositories/LocalSeoRepository";
import { listProjects } from "@/server/features/projects/services/projects";
import { SocialService } from "@/server/features/portfolio/SocialService";
import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { Ga4ReportError } from "@/server/lib/ga4Errors";
import { LocalScanStatus } from "@/shared/local-seo";

// The "All sites" page: one row of headline numbers per project, from data the
// app already has. Google Search Console and GA4 are Google's free APIs; every
// other section reads stored results. Nothing here calls DataForSEO, and
// nothing reconciles running jobs (the AI and local tracker services do), so
// opening the page never spends credits or changes state. Social numbers come
// from Meta's free Graph API (SocialService).

/** A number this period and the one before, for the page's deltas. */
type Pair = { current: number | null; previous: number | null };

type PortfolioSite = {
  projectId: string;
  name: string;
  domain: string | null;
  search: {
    clicks: Pair;
    impressions: Pair;
    position: Pair;
    daily: { date: string; clicks: number }[];
  } | null;
  organic: { sessions: Pair } | null;
  rankings: {
    domain: string;
    keywords: number;
    top3: Pair;
    top10: Pair;
    checkedAt: string | null;
  } | null;
  ai: { mentionRate: Pair; citationRate: Pair } | null;
  local: {
    businessName: string;
    top3Percent: Pair;
    averageRank: Pair;
    checkedAt: string | null;
  } | null;
  audit: {
    projectId: string;
    status: string;
    pagesCrawled: number;
    startedAt: string;
    topIssue: { issueType: string; severity: string; count: number } | null;
  } | null;
  social: Awaited<ReturnType<typeof SocialService.getForDomain>>;
  /** Sections that failed to load (not ones that aren't set up). */
  failed: string[];
};

const RANK_COMPARE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function hostOf(domain: string | null) {
  return (domain ?? "").replace(/^https?:\/\//, "").replace(/^www\./, "");
}

async function getSearch(projectId: string): Promise<PortfolioSite["search"]> {
  if (!(await GscConnectionRepository.getByProjectId(projectId))) return null;
  const { startDate, endDate } = resolveDateRange({
    dateRange: "last_28_days",
  });
  const before = previousPeriod(startDate, endDate);
  try {
    const [current, previous] = await Promise.all([
      GscService.getPerformance({
        projectId,
        startDate,
        endDate,
        dimensions: ["date"],
      }),
      GscService.getPerformance({
        projectId,
        ...before,
        dimensions: ["date"],
      }),
    ]);
    const now = sumSearchTotals(current.rows);
    const then = sumSearchTotals(previous.rows);
    return {
      clicks: { current: now.clicks, previous: then.clicks },
      impressions: { current: now.impressions, previous: then.impressions },
      position: {
        current: now.impressions ? now.position : null,
        previous: then.impressions ? then.position : null,
      },
      daily: buildDailyTrend(current.rows, startDate, endDate).map((day) => ({
        date: day.date,
        clicks: day.clicks,
      })),
    };
  } catch (error) {
    // A dead grant reads as "not connected", as on the project dashboard.
    if (error instanceof GscNotConnectedError || isExpectedGrantFailure(error))
      return null;
    throw error;
  }
}

async function getOrganic(
  projectId: string,
): Promise<PortfolioSite["organic"]> {
  if (!(await Ga4ConnectionRepository.getByProjectId(projectId))) return null;
  try {
    const overview = await Ga4OrganicOverviewService.getOrganicOverview({
      projectId,
    });
    return {
      sessions: {
        current: sessions(overview.current),
        previous: sessions(overview.previous),
      },
    };
  } catch (error) {
    if (
      error instanceof Ga4ReportError &&
      (error.code === "ga4_not_connected" ||
        error.code === "ga4_reconnect_required" ||
        error.code === "ga4_property_inaccessible")
    )
      return null;
    throw error;
  }
}

function sessions(row: Record<string, string | number | null> | null) {
  return typeof row?.sessions === "number" ? row.sessions : null;
}

function top10(run: { top3: number; top4to10: number }) {
  return Number(run.top3) + Number(run.top4to10);
}

async function getRankings(
  projectId: string,
  domain: string | null,
): Promise<PortfolioSite["rankings"]> {
  const configs = await RankTrackingRepository.getConfigSummaries(projectId);
  // The project's own domain when it is tracked, as on the project dashboard.
  const config =
    configs.find((c) => hostOf(c.domain) === hostOf(domain)) ?? configs[0];
  if (!config) return null;
  const device = config.devices === "mobile" ? "mobile" : "desktop";
  const runs = await RankTrackingRepository.getConfigTrend(
    config.id,
    device,
    RANK_COMPARE_DAYS * 6,
  );
  const latest = runs.at(-1);
  if (!latest) return null;
  // The newest run at least a week older than the latest one.
  const cutoff = Date.parse(latest.checkedAt) - RANK_COMPARE_DAYS * DAY_MS;
  const earlier = runs
    .filter((run) => Date.parse(run.checkedAt) <= cutoff)
    .at(-1);
  return {
    domain: config.domain,
    keywords: config.keywordCount,
    top3: {
      current: Number(latest.top3),
      previous: earlier ? Number(earlier.top3) : null,
    },
    top10: {
      current: top10(latest),
      previous: earlier ? top10(earlier) : null,
    },
    checkedAt: latest.checkedAt,
  };
}

async function getAi(projectId: string): Promise<PortfolioSite["ai"]> {
  const trend = await loadAiTrend({ projectId, days: 28 });
  if (trend.comparison === "no_data") return null;
  // Without a fair comparison there is no "previous" to show a change against.
  const fair = trend.comparison === "comparable";
  return {
    mentionRate: {
      current: trend.mentions.current,
      previous: fair ? trend.mentions.previous : null,
    },
    citationRate: {
      current: trend.citations.current,
      previous: fair ? trend.citations.previous : null,
    },
  };
}

async function getLocal(projectId: string): Promise<PortfolioSite["local"]> {
  const [tracker] = await LocalSeoRepository.listTrackers(projectId);
  if (!tracker) return null;
  const checks = (
    await LocalSeoRepository.listChecks(projectId, tracker.id)
  ).filter(
    (check) =>
      check.status === LocalScanStatus.Completed ||
      check.status === LocalScanStatus.Partial,
  );
  const [latest, previous] = checks;
  if (!latest) return null;
  const checkIds = checks.slice(0, 2).map((check) => check.id);
  const [scans, summaries] = await Promise.all([
    LocalSeoRepository.listScans(projectId, tracker.id, checkIds),
    LocalSeoRepository.getScanSummaries(projectId, tracker.id, checkIds),
  ]);
  const checkByScan = new Map(scans.map((scan) => [scan.id, scan.checkId]));
  // The same math as the Local SEO page, over every keyword in the check.
  const summarise = (checkId: string | undefined) => {
    if (!checkId) return { top3Percent: null, averageRank: null };
    const rows = summaries.filter(
      (row) => checkByScan.get(row.scanId) === checkId,
    );
    const completed = rows.reduce((sum, row) => sum + row.completed, 0);
    const found = rows.reduce((sum, row) => sum + row.found, 0);
    const top3 = rows.reduce((sum, row) => sum + row.top3, 0);
    const rankTotal = rows.reduce((sum, row) => sum + row.rankTotal, 0);
    return {
      top3Percent: completed ? Math.round((top3 / completed) * 100) : null,
      averageRank: found ? Number((rankTotal / found).toFixed(1)) : null,
    };
  };
  const now = summarise(latest.id);
  const then = summarise(previous?.id);
  return {
    businessName: tracker.title,
    top3Percent: { current: now.top3Percent, previous: then.top3Percent },
    averageRank: { current: now.averageRank, previous: then.averageRank },
    checkedAt: latest.completedAt ?? latest.createdAt,
  };
}

async function getAudit(
  projectId: string,
  domain: string | null,
): Promise<PortfolioSite["audit"]> {
  const { audit } = await DashboardService.getOverview({ projectId, domain });
  if (!audit) return null;
  return {
    projectId,
    status: audit.status,
    pagesCrawled: audit.pagesCrawled,
    startedAt: audit.startedAt,
    topIssue: audit.topIssues[0] ?? null,
  };
}

async function getSite(project: {
  id: string;
  name: string;
  domain: string | null;
}): Promise<PortfolioSite> {
  const failed: string[] = [];
  // One section failing (a Google outage, a quota) leaves the rest of the row.
  const attempt = async <T>(name: string, load: () => Promise<T>) => {
    try {
      return await load();
    } catch (error) {
      console.error(`portfolio: ${name} failed for ${project.id}`, error);
      failed.push(name);
      return null;
    }
  };
  const [search, organic, rankings, ai, local, audit, social] =
    await Promise.all([
      attempt("Search Console", () => getSearch(project.id)),
      attempt("Google Analytics", () => getOrganic(project.id)),
      attempt("Rankings", () => getRankings(project.id, project.domain)),
      attempt("AI visibility", () => getAi(project.id)),
      attempt("Local SEO", () => getLocal(project.id)),
      attempt("Site audit", () => getAudit(project.id, project.domain)),
      attempt("Social", () => SocialService.getForDomain(project.domain)),
    ]);
  return {
    projectId: project.id,
    name: project.name,
    domain: project.domain,
    search,
    organic,
    rankings,
    ai,
    local,
    audit,
    social,
    failed,
  };
}

export const PortfolioService = {
  async getOverview(access: {
    organizationId: string;
    userId: string;
    role: string;
  }): Promise<{ sites: PortfolioSite[] }> {
    const projects = await listProjects(access);
    return { sites: await Promise.all(projects.map(getSite)) };
  },
};
