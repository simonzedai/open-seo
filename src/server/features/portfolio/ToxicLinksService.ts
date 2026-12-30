import { env } from "cloudflare:workers";
import { sortBy } from "remeda";
import { z } from "zod";
// oxlint-disable-next-line openseo/billing-imports -- self-host only, which pays DataForSEO directly
import { fetchReferringDomains } from "@/server/lib/dataforseo/backlinks";
import { normalizeDomainInput } from "@/server/lib/domainUtils";

// The sites linking to a project's site, by DataForSEO's spam score, and the
// disavow list kept for it. Google replaces the whole disavow file on each
// upload, so the list is stored and every download carries all of it.
//
// Cost (DataForSEO, self-host): one referring_domains call for up to 1,000
// domains, ~$0.02 plus ~$0.03 per 1,000 rows. It runs only when asked; the
// last check is kept in KV and shown for free.

const ROWS = 1000;

const checkSchema = z.object({
  checkedAt: z.string(),
  totalDomains: z.number(),
  domains: z.array(
    z.object({
      domain: z.string(),
      spamScore: z.number(),
      backlinks: z.number().nullable(),
      rank: z.number().nullable(),
      firstSeen: z.string().nullable(),
    }),
  ),
});
const disavowSchema = z.object({
  updatedAt: z.string(),
  domains: z.array(z.string()),
});

const checkKey = (site: string) => `toxic-links:v1:${site}`;
const disavowKey = (site: string) => `disavow:v1:${site}`;

async function read<T extends z.ZodTypeAny>(key: string, schema: T) {
  const parsed = schema.safeParse(await env.KV.get(key, "json"));
  return parsed.success ? parsed.data : null;
}

async function runCheck(site: string) {
  const { data } = await fetchReferringDomains({
    target: site,
    hideSpam: false,
    limit: ROWS,
    orderBy: ["backlinks_spam_score,desc", "backlinks,desc"],
  });
  const check: z.infer<typeof checkSchema> = {
    checkedAt: new Date().toISOString(),
    totalDomains: data.totalCount ?? data.items.length,
    domains: data.items.flatMap((item) =>
      item.domain
        ? [
            {
              domain: item.domain,
              spamScore: item.backlinks_spam_score ?? 0,
              backlinks: item.backlinks ?? null,
              rank: item.rank ?? null,
              firstSeen: item.first_seen ?? null,
            },
          ]
        : [],
    ),
  };
  await env.KV.put(checkKey(site), JSON.stringify(check));
  return check;
}

export const ToxicLinksService = {
  /** The last check (free), or a new one when `refresh` is set (paid). */
  async get(domain: string, refresh: boolean) {
    const site = normalizeDomainInput(domain, true);
    const [check, disavow] = await Promise.all([
      refresh ? runCheck(site) : read(checkKey(site), checkSchema),
      read(disavowKey(site), disavowSchema),
    ]);
    return { site, check, disavowed: disavow?.domains ?? [] };
  },

  /** Replace the site's disavow list. */
  async saveDisavow(domain: string, domains: string[]) {
    const site = normalizeDomainInput(domain, true);
    const list = sortBy([...new Set(domains)], (d) => d);
    await env.KV.put(
      disavowKey(site),
      JSON.stringify({ updatedAt: new Date().toISOString(), domains: list }),
    );
    return list;
  },
};
