import { env } from "cloudflare:workers";
import { z } from "zod";
// oxlint-disable-next-line openseo/billing-imports -- self-host only, which pays DataForSEO directly
import { dataforseoPost } from "@/server/lib/dataforseo/core";
import { assertOk, parseTaskItems } from "@/server/lib/dataforseo/envelope";

// The sites that rank beside the project's site on Google, by how many
// keywords they share with it: the competitors a project's list may be
// missing. One Labs competitors_domain call (~$0.02), kept 30 days.

const REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
const ROWS = 60;

const itemSchema = z.object({
  domain: z.string(),
  intersections: z.number().nullish(),
  avg_position: z.number().nullish(),
  full_domain_metrics: z
    .object({
      organic: z.object({ count: z.number().nullish() }).nullish(),
    })
    .nullish(),
});
const suggestionSchema = z.object({
  domain: z.string(),
  sharedKeywords: z.number(),
  averagePosition: z.number().nullable(),
  totalKeywords: z.number().nullable(),
});
const storedSchema = z.object({
  fetchedAt: z.string(),
  suggestions: z.array(suggestionSchema),
});

async function fetchSuggestions(scope: {
  site: string;
  locationCode: number;
  languageCode: string;
}) {
  const response = await dataforseoPost(
    "/v3/dataforseo_labs/google/competitors_domain/live",
    [
      {
        target: scope.site,
        location_code: scope.locationCode,
        language_code: scope.languageCode,
        exclude_top_domains: true,
        item_types: ["organic"],
        limit: ROWS,
      },
    ],
  );
  const task = assertOk(response, { treatNoResultsAsEmpty: true });
  return parseTaskItems("competitors-domain", task, itemSchema).map((item) => ({
    domain: item.domain.replace(/^www\./, ""),
    sharedKeywords: item.intersections ?? 0,
    averagePosition:
      item.avg_position == null ? null : Math.round(item.avg_position),
    totalKeywords: item.full_domain_metrics?.organic?.count ?? null,
  }));
}

export const CompetitorSuggestionService = {
  async suggest(
    scope: { site: string; locationCode: number; languageCode: string },
    exclude: string[],
  ) {
    const key = `competitor-suggestions:v1:${scope.locationCode}:${scope.languageCode}:${scope.site}`;
    const stored = storedSchema.safeParse(await env.KV.get(key, "json"));
    let suggestions: z.infer<typeof suggestionSchema>[];
    if (
      stored.success &&
      Date.now() - Date.parse(stored.data.fetchedAt) <= REFRESH_MS
    ) {
      suggestions = stored.data.suggestions;
    } else {
      suggestions = await fetchSuggestions(scope);
      await env.KV.put(
        key,
        JSON.stringify({ fetchedAt: new Date().toISOString(), suggestions }),
      );
    }
    const skip = new Set([scope.site, ...exclude]);
    return suggestions.filter((s) => !skip.has(s.domain));
  },
};
