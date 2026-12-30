import { env } from "cloudflare:workers";
import { sortBy } from "remeda";
import { z } from "zod";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
// oxlint-disable-next-line openseo/billing-imports -- self-host only, which pays DataForSEO directly
import { fetchBacklinksHistory } from "@/server/lib/dataforseo/backlinks";
// oxlint-disable-next-line openseo/billing-imports -- self-host only, which pays DataForSEO directly
import { dataforseoPost } from "@/server/lib/dataforseo/core";
import { assertOk, parseTaskItems } from "@/server/lib/dataforseo/envelope";
// oxlint-disable-next-line openseo/billing-imports -- self-host only, which pays DataForSEO directly
import { fetchDomainRankOverview } from "@/server/lib/dataforseo/labs";

// Monthly Google visibility for a site and its competitors, plus the site's
// backlink growth, kept in the app KV so the history outlives DataForSEO's
// own window and grows every month.
//
// Costs (DataForSEO, self-host): the first look at a domain backfills its
// history with historical_rank_overview (~$0.13); after that one
// domain_rank_overview (~$0.01) a month adds the new month. Backlink history
// (~$0.02 for a year) refreshes monthly for the site itself. Labs data only
// changes monthly, so nothing refreshes more often. Domains are shared across
// projects, so a competitor several sites track costs once.

const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
// DataForSEO limits concurrent live requests per account.
const PARALLEL_DOMAINS = 4;

const visibilityMonthSchema = z.object({
  month: z.string(), // YYYY-MM
  keywords: z.number(),
  traffic: z.number(),
  top3: z.number(),
  top10: z.number(),
});
const backlinkMonthSchema = z.object({
  month: z.string(),
  backlinks: z.number(),
  referringDomains: z.number(),
});
type VisibilityMonth = z.infer<typeof visibilityMonthSchema>;
type BacklinkMonth = z.infer<typeof backlinkMonthSchema>;
type Stored<T> = { fetchedAt: string; months: T[] };

const organicSchema = z
  .object({
    count: z.number().nullish(),
    etv: z.number().nullish(),
    pos_1: z.number().nullish(),
    pos_2_3: z.number().nullish(),
    pos_4_10: z.number().nullish(),
  })
  .nullish();
const historyItemSchema = z.object({
  year: z.number(),
  month: z.number(),
  metrics: z.object({ organic: organicSchema }).nullish(),
});

function toMonth(
  month: string,
  organic: z.infer<typeof organicSchema>,
): VisibilityMonth {
  const top3 = (organic?.pos_1 ?? 0) + (organic?.pos_2_3 ?? 0);
  return {
    month,
    keywords: organic?.count ?? 0,
    traffic: Math.round(organic?.etv ?? 0),
    top3,
    top10: top3 + (organic?.pos_4_10 ?? 0),
  };
}

/** Newer months replace older copies of the same month; oldest first. */
function merge<T extends { month: string }>(old: T[], fresh: T[]): T[] {
  const byMonth = new Map(old.map((m) => [m.month, m]));
  for (const m of fresh) byMonth.set(m.month, m);
  return sortBy([...byMonth.values()], (m) => m.month);
}

async function readStored<T extends z.ZodTypeAny>(
  key: string,
  monthSchema: T,
): Promise<Stored<z.infer<T>> | null> {
  const parsed = z
    .object({ fetchedAt: z.string(), months: z.array(monthSchema) })
    .safeParse(await env.KV.get(key, "json"));
  // Missing or from an older shape: fetch it again.
  return parsed.success ? parsed.data : null;
}

const isStale = (stored: Stored<unknown>, now: number) =>
  now - Date.parse(stored.fetchedAt) > REFRESH_MS;

async function fetchHistoricalVisibility(
  domain: string,
  locationCode: number,
  languageCode: string,
): Promise<VisibilityMonth[]> {
  const response = await dataforseoPost(
    "/v3/dataforseo_labs/google/historical_rank_overview/live",
    [
      {
        target: domain,
        location_code: locationCode,
        language_code: languageCode,
      },
    ],
  );
  const task = assertOk(response, { treatNoResultsAsEmpty: true });
  return parseTaskItems(
    "historical-rank-overview",
    task,
    historyItemSchema,
  ).map((item) =>
    toMonth(
      `${item.year}-${String(item.month).padStart(2, "0")}`,
      item.metrics?.organic,
    ),
  );
}

async function getVisibility(
  domain: string,
  locationCode: number,
  languageCode: string,
  now: number,
): Promise<VisibilityMonth[]> {
  const key = `visibility:v1:${locationCode}:${languageCode}:${domain}`;
  const stored = await readStored(key, visibilityMonthSchema);
  if (stored && !isStale(stored, now)) return stored.months;

  let fresh: VisibilityMonth[];
  if (stored) {
    const { data } = await fetchDomainRankOverview({
      target: domain,
      locationCode,
      languageCode,
    });
    const organic = organicSchema.parse(data[0]?.metrics?.organic ?? null);
    fresh = [toMonth(new Date(now).toISOString().slice(0, 7), organic)];
  } else {
    fresh = await fetchHistoricalVisibility(domain, locationCode, languageCode);
  }
  const months = merge(stored?.months ?? [], fresh);
  await env.KV.put(
    key,
    JSON.stringify({ fetchedAt: new Date(now).toISOString(), months }),
  );
  return months;
}

async function getBacklinks(
  domain: string,
  now: number,
): Promise<BacklinkMonth[]> {
  const key = `backlink-history:v1:${domain}`;
  const stored = await readStored(key, backlinkMonthSchema);
  if (stored && !isStale(stored, now)) return stored.months;

  const { data } = await fetchBacklinksHistory({
    target: domain,
    dateFrom: new Date(now - 365 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10),
    dateTo: new Date(now).toISOString().slice(0, 10),
  });
  const fresh = data.flatMap((item) =>
    typeof item.date === "string"
      ? [
          {
            month: item.date.slice(0, 7),
            backlinks: item.backlinks ?? 0,
            referringDomains: item.referring_domains ?? 0,
          },
        ]
      : [],
  );
  const months = merge(stored?.months ?? [], fresh);
  await env.KV.put(
    key,
    JSON.stringify({ fetchedAt: new Date(now).toISOString(), months }),
  );
  return months;
}

function hostOf(domain: string) {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

export const VisibilityHistoryService = {
  async getHistory(project: {
    id: string;
    domain: string;
    locationCode: number;
    languageCode: string;
  }) {
    const now = Date.now();
    const site = hostOf(project.domain);
    const competitors = (
      await ProjectContextRepository.listCompetitors(project.id)
    )
      .map((c) => hostOf(c.domain))
      .filter((domain) => domain && domain !== site);
    const domains = [site, ...new Set(competitors)];

    const failed: string[] = [];
    const visibility: { domain: string; months: VisibilityMonth[] }[] = [];
    for (let i = 0; i < domains.length; i += PARALLEL_DOMAINS) {
      const batch = domains.slice(i, i + PARALLEL_DOMAINS);
      const results = await Promise.all(
        batch.map(async (domain) => {
          try {
            return {
              domain,
              months: await getVisibility(
                domain,
                project.locationCode,
                project.languageCode,
                now,
              ),
            };
          } catch (error) {
            console.error(`visibility history failed for ${domain}`, error);
            failed.push(domain);
            return null;
          }
        }),
      );
      visibility.push(...results.filter((r) => r !== null));
    }

    let backlinks: BacklinkMonth[] | null = null;
    try {
      backlinks = await getBacklinks(site, now);
    } catch (error) {
      console.error(`backlink history failed for ${site}`, error);
      failed.push(`${site} backlinks`);
    }

    return { site, visibility, backlinks, failed };
  },
};
