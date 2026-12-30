import { env } from "cloudflare:workers";
import { sortBy } from "remeda";
import { z } from "zod";
import { CompetitorSuggestionService } from "@/server/features/portfolio/CompetitorSuggestionService";
import { ProjectContextRepository } from "@/server/features/project-context/repositories/ProjectContextRepository";
// oxlint-disable-next-line openseo/billing-imports -- self-host only, which pays DataForSEO directly
import { dataforseoPost } from "@/server/lib/dataforseo/core";
import { assertOk, parseTaskItems } from "@/server/lib/dataforseo/envelope";
import { normalizeDomainInput } from "@/server/lib/domainUtils";
import { AppError } from "@/server/lib/errors";

// Keyword and backlink gap between a site and up to three competitors: the
// keywords they rank for and the site doesn't, the shared keywords where they
// rank higher, and the sites that link to them but not to the site.
//
// Costs (DataForSEO, self-host): per competitor, two Labs domain_intersection
// calls (~$0.02 each for 100 keywords) and one Backlinks domain_intersection
// (~$0.025 for 100 domains), so about $0.06. Each competitor's result is kept
// in the app KV for 30 days, so comparing again within the month is free.

const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
const ROWS = 100;
export const MAX_GAP_COMPETITORS = 3;
// DataForSEO's spam score runs 0–100. Sites from here are no outreach target,
// and they crowd the top of the list: they link to everyone.
const SPAM_LIMIT = 30;

const serpElementSchema = z
  .object({ rank_group: z.number().nullish(), url: z.string().nullish() })
  .nullish();
const keywordItemSchema = z.object({
  keyword_data: z.object({
    keyword: z.string(),
    keyword_info: z.object({ search_volume: z.number().nullish() }).nullish(),
    keyword_properties: z
      .object({ keyword_difficulty: z.number().nullish() })
      .nullish(),
    search_intent_info: z
      .object({ main_intent: z.string().nullish() })
      .nullish(),
  }),
  first_domain_serp_element: serpElementSchema,
  second_domain_serp_element: serpElementSchema,
});
const linkItemSchema = z.object({
  domain_intersection: z.record(
    z.string(),
    z.object({
      target: z.string(),
      rank: z.number().nullish(),
      backlinks: z.number().nullish(),
      backlinks_spam_score: z.number().nullish(),
    }),
  ),
});

const storedKeywordSchema = z.object({
  keyword: z.string(),
  volume: z.number().nullable(),
  difficulty: z.number().nullable(),
  intent: z.string().nullable(),
  theirRank: z.number().nullable(),
  theirUrl: z.string().nullable(),
  yourRank: z.number().nullable(),
});
const storedLinkSchema = z.object({
  domain: z.string(),
  rank: z.number().nullable(),
  backlinks: z.number().nullable(),
  spamScore: z.number().nullable(),
});
const storedGapSchema = z.object({
  fetchedAt: z.string(),
  missing: z.array(storedKeywordSchema),
  weaker: z.array(storedKeywordSchema),
  links: z.array(storedLinkSchema),
});
type StoredKeyword = z.infer<typeof storedKeywordSchema>;
type StoredGap = z.infer<typeof storedGapSchema>;

type Scope = { site: string; locationCode: number; languageCode: string };

const gapKey = (scope: Scope, competitor: string) =>
  `gap:v1:${scope.locationCode}:${scope.languageCode}:${scope.site}:${competitor}`;

async function readGap(key: string): Promise<StoredGap | null> {
  const parsed = storedGapSchema.safeParse(await env.KV.get(key, "json"));
  return parsed.success ? parsed.data : null;
}

/** Keywords the competitor ranks for: without the site, or beside it. */
async function fetchKeywords(
  scope: Scope,
  competitor: string,
  shared: boolean,
): Promise<StoredKeyword[]> {
  const response = await dataforseoPost(
    "/v3/dataforseo_labs/google/domain_intersection/live",
    [
      {
        target1: competitor,
        target2: scope.site,
        location_code: scope.locationCode,
        language_code: scope.languageCode,
        intersections: shared,
        limit: ROWS,
        order_by: ["keyword_data.keyword_info.search_volume,desc"],
      },
    ],
  );
  const task = assertOk(response, { treatNoResultsAsEmpty: true });
  return parseTaskItems("domain-intersection", task, keywordItemSchema).map(
    (item) => ({
      keyword: item.keyword_data.keyword,
      volume: item.keyword_data.keyword_info?.search_volume ?? null,
      difficulty:
        item.keyword_data.keyword_properties?.keyword_difficulty ?? null,
      intent: item.keyword_data.search_intent_info?.main_intent ?? null,
      theirRank: item.first_domain_serp_element?.rank_group ?? null,
      theirUrl: item.first_domain_serp_element?.url ?? null,
      yourRank: shared
        ? (item.second_domain_serp_element?.rank_group ?? null)
        : null,
    }),
  );
}

/** Sites linking to the competitor and not to the site. */
async function fetchLinks(scope: Scope, competitor: string) {
  const response = await dataforseoPost(
    "/v3/backlinks/domain_intersection/live",
    [
      {
        targets: { "1": competitor },
        exclude_targets: [scope.site],
        limit: ROWS,
        order_by: ["1.rank,desc"],
      },
    ],
  );
  const task = assertOk(response, { treatNoResultsAsEmpty: true });
  return parseTaskItems("backlinks-domain-intersection", task, linkItemSchema)
    .map((item) => item.domain_intersection["1"])
    .filter((link) => link !== undefined)
    .map((link) => ({
      domain: link.target,
      rank: link.rank ?? null,
      backlinks: link.backlinks ?? null,
      spamScore: link.backlinks_spam_score ?? null,
    }));
}

async function getGap(scope: Scope, competitor: string, now: number) {
  const key = gapKey(scope, competitor);
  const stored = await readGap(key);
  if (stored && now - Date.parse(stored.fetchedAt) <= REFRESH_MS) return stored;

  const [missing, shared, links] = await Promise.all([
    fetchKeywords(scope, competitor, false),
    fetchKeywords(scope, competitor, true),
    fetchLinks(scope, competitor),
  ]);
  const gap: StoredGap = {
    fetchedAt: new Date(now).toISOString(),
    missing,
    weaker: shared.filter(
      (k) =>
        k.theirRank !== null && k.yourRank !== null && k.theirRank < k.yourRank,
    ),
    links,
  };
  await env.KV.put(key, JSON.stringify(gap));
  return gap;
}

type Ranking = { domain: string; rank: number | null; url: string | null };
type GapKeyword = Omit<StoredKeyword, "theirRank" | "theirUrl"> & {
  competitors: Ranking[];
};

/** One row per keyword, with each competitor's position. */
function mergeKeywords(
  perCompetitor: { domain: string; keywords: StoredKeyword[] }[],
): GapKeyword[] {
  const byKeyword = new Map<string, GapKeyword>();
  for (const { domain, keywords } of perCompetitor) {
    for (const k of keywords) {
      const ranking = { domain, rank: k.theirRank, url: k.theirUrl };
      const row = byKeyword.get(k.keyword);
      if (row) row.competitors.push(ranking);
      else
        byKeyword.set(k.keyword, {
          keyword: k.keyword,
          volume: k.volume,
          difficulty: k.difficulty,
          intent: k.intent,
          yourRank: k.yourRank,
          competitors: [ranking],
        });
    }
  }
  return sortBy(
    [...byKeyword.values()],
    [(row) => row.competitors.length, "desc"],
    [(row) => row.volume ?? 0, "desc"],
  );
}

async function projectScope(project: {
  id: string;
  domain: string;
  locationCode: number;
  languageCode: string;
}) {
  const competitors = (
    await ProjectContextRepository.listCompetitors(project.id)
  ).flatMap((c) => {
    // A domain typed by hand may not parse: skip it rather than fail the page.
    try {
      return [normalizeDomainInput(c.domain, true)];
    } catch {
      return [];
    }
  });
  const site = normalizeDomainInput(project.domain, true);
  return {
    scope: {
      site,
      locationCode: project.locationCode,
      languageCode: project.languageCode,
    },
    competitors: [...new Set(competitors)].filter((d) => d !== site),
  };
}

type GapProject = Parameters<typeof projectScope>[0];

export const GapService = {
  /** The project's competitors, and when each was last compared. Free. */
  async listCompetitors(project: GapProject) {
    const { scope, competitors } = await projectScope(project);
    return {
      site: scope.site,
      competitors: await Promise.all(
        competitors.map(async (domain) => ({
          domain,
          comparedAt: (await readGap(gapKey(scope, domain)))?.fetchedAt ?? null,
        })),
      ),
    };
  },

  /** Sites ranking beside the site that the project doesn't list. ~$0.02. */
  async suggestCompetitors(project: GapProject) {
    const { scope, competitors } = await projectScope(project);
    return CompetitorSuggestionService.suggest(scope, competitors);
  },

  async compare(project: GapProject, requested: string[]) {
    const { scope, competitors } = await projectScope(project);
    const chosen = [...new Set(requested)];
    if (!chosen.length || chosen.length > MAX_GAP_COMPETITORS)
      throw new AppError(
        "VALIDATION_ERROR",
        `Choose 1 to ${MAX_GAP_COMPETITORS} competitors.`,
      );
    if (chosen.some((domain) => !competitors.includes(domain)))
      throw new AppError(
        "VALIDATION_ERROR",
        "Add the competitor to the project's context first.",
      );

    const now = Date.now();
    const failed: string[] = [];
    const gaps: { domain: string; gap: StoredGap }[] = [];
    // One competitor at a time: each already runs three requests at once.
    for (const domain of chosen) {
      try {
        gaps.push({ domain, gap: await getGap(scope, domain, now) });
      } catch (error) {
        console.error(`competitor gap failed for ${domain}`, error);
        failed.push(domain);
      }
    }

    const linksByDomain = new Map<
      string,
      {
        domain: string;
        rank: number | null;
        spamScore: number | null;
        linksTo: string[];
      }
    >();
    const spam = new Set<string>();
    for (const { domain, gap } of gaps) {
      for (const link of gap.links) {
        if ((link.spamScore ?? 0) >= SPAM_LIMIT) {
          spam.add(link.domain);
          continue;
        }
        const row = linksByDomain.get(link.domain);
        if (row) row.linksTo.push(domain);
        else
          linksByDomain.set(link.domain, {
            domain: link.domain,
            rank: link.rank,
            spamScore: link.spamScore,
            linksTo: [domain],
          });
      }
    }

    return {
      site: scope.site,
      compared: gaps.map((g) => g.domain),
      missing: mergeKeywords(
        gaps.map((g) => ({ domain: g.domain, keywords: g.gap.missing })),
      ),
      weaker: mergeKeywords(
        gaps.map((g) => ({ domain: g.domain, keywords: g.gap.weaker })),
      ),
      links: sortBy(
        [...linksByDomain.values()],
        [(row) => row.linksTo.length, "desc"],
        [(row) => row.rank ?? 0, "desc"],
      ),
      spamHidden: spam.size,
      failed,
    };
  },
};
