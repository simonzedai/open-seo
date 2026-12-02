import { env } from "cloudflare:workers";
import { z } from "zod";

// Instagram and Facebook Page numbers for the All sites cards, from Meta's
// Graph API (free). The owner stores the accounts in the app KV under
// social:meta-accounts: each site's domain with its Page, the Page's
// never-expiring token, and the Instagram account linked to it. Results are
// kept six hours so opening the page stays fast and well inside Meta's limits.

const GRAPH = "https://graph.facebook.com/v23.0";
const CACHE_SECONDS = 6 * 60 * 60;
const DAY = 24 * 60 * 60;
const PERIOD_DAYS = 28;

const accountsSchema = z.array(
  z.object({
    domain: z.string(),
    page: z.object({ id: z.string(), name: z.string(), token: z.string() }),
    instagram: z.object({ id: z.string(), username: z.string() }).nullish(),
  }),
);

type Pair = { current: number | null; previous: number | null };
const socialAccountSchema = z.object({
  network: z.enum(["instagram", "facebook"]),
  name: z.string(),
  url: z.string(),
  followers: z.number().nullable(),
  reach: z.object({
    current: z.number().nullable(),
    previous: z.number().nullable(),
  }),
  views: z.object({
    current: z.number().nullable(),
    previous: z.number().nullable(),
  }),
});
type SocialAccount = z.infer<typeof socialAccountSchema>;
const cacheSchema = z.array(socialAccountSchema);

const insightsSchema = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      total_value: z.object({ value: z.number() }).nullish(),
      values: z
        .array(z.object({ value: z.unknown(), end_time: z.string() }))
        .nullish(),
    }),
  ),
});
const followersSchema = z.object({ followers_count: z.number().nullish() });

async function graph<T extends z.ZodTypeAny>(
  path: string,
  params: Record<string, string>,
  token: string,
  schema: T,
): Promise<z.infer<T>> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [key, value] of Object.entries(params))
    url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok)
    throw new Error(`Meta Graph ${path} answered ${response.status}`);
  return schema.parse(await response.json());
}

/** Unix seconds for the current and previous 28-day windows. */
function windows(now: number) {
  const end = Math.floor(now / 1000);
  const mid = end - PERIOD_DAYS * DAY;
  return {
    current: { since: String(mid), until: String(end) },
    previous: { since: String(mid - PERIOD_DAYS * DAY), until: String(mid) },
  };
}

async function instagram(
  ig: { id: string; username: string },
  token: string,
  now: number,
): Promise<SocialAccount> {
  const range = windows(now);
  const totals = async (window: { since: string; until: string }) => {
    const { data } = await graph(
      `/${ig.id}/insights`,
      {
        metric: "reach,views",
        period: "day",
        metric_type: "total_value",
        ...window,
      },
      token,
      insightsSchema,
    );
    const pick = (name: string) =>
      data.find((m) => m.name === name)?.total_value?.value ?? null;
    return { reach: pick("reach"), views: pick("views") };
  };
  const [profile, current, previous] = await Promise.all([
    graph(`/${ig.id}`, { fields: "followers_count" }, token, followersSchema),
    totals(range.current),
    totals(range.previous),
  ]);
  return {
    network: "instagram",
    name: `@${ig.username}`,
    url: `https://www.instagram.com/${ig.username}/`,
    followers: profile.followers_count ?? null,
    reach: { current: current.reach, previous: previous.reach },
    views: { current: current.views, previous: previous.views },
  };
}

/** Daily values summed, split into the current and previous windows. */
function splitSum(
  values: { value: unknown; end_time: string }[],
  mid: number,
): Pair {
  let current = 0;
  let previous = 0;
  for (const { value, end_time } of values) {
    if (typeof value !== "number") continue;
    if (Date.parse(end_time) / 1000 > mid) current += value;
    else previous += value;
  }
  return { current, previous };
}

async function facebook(
  page: { id: string; name: string; token: string },
  now: number,
): Promise<SocialAccount> {
  const range = windows(now);
  const mid = Number(range.current.since);
  const [profile, daily, rolling] = await Promise.all([
    graph(
      `/${page.id}`,
      { fields: "followers_count" },
      page.token,
      followersSchema,
    ),
    graph(
      `/${page.id}/insights`,
      {
        metric: "page_media_view",
        period: "day",
        since: range.previous.since,
        until: range.current.until,
      },
      page.token,
      insightsSchema,
    ),
    // Unique reach can't be summed by day: read the rolling 28-day figure at
    // the end of each window.
    graph(
      `/${page.id}/insights`,
      {
        metric: "page_total_media_view_unique",
        period: "days_28",
        since: range.previous.since,
        until: range.current.until,
      },
      page.token,
      insightsSchema,
    ),
  ]);
  const reachValues = rolling.data[0]?.values ?? [];
  const reachAt = (time: number) => {
    const point = reachValues
      .filter((v) => Date.parse(v.end_time) / 1000 <= time)
      .at(-1);
    return typeof point?.value === "number" ? point.value : null;
  };
  return {
    network: "facebook",
    name: page.name,
    url: `https://www.facebook.com/${page.id}`,
    followers: profile.followers_count ?? null,
    reach: {
      current: reachAt(Number(range.current.until)),
      previous: reachAt(mid),
    },
    views: splitSum(daily.data[0]?.values ?? [], mid),
  };
}

export const SocialService = {
  /** The site's social accounts with their numbers; null when none is set up. */
  async getForDomain(domain: string | null): Promise<SocialAccount[] | null> {
    if (!domain) return null;
    const host = domain.replace(/^https?:\/\//, "").replace(/^www\./, "");
    const configured = accountsSchema.safeParse(
      await env.KV.get("social:meta-accounts", "json"),
    );
    const accounts = configured.success
      ? configured.data.filter((a) => a.domain === host)
      : [];
    if (!accounts.length) return null;

    const cacheKey = `social:cache:v1:${host}`;
    const cached = cacheSchema.safeParse(await env.KV.get(cacheKey, "json"));
    if (cached.success) return cached.data;

    const now = Date.now();
    const result = (
      await Promise.all(
        accounts.map((account) =>
          Promise.all([
            account.instagram
              ? instagram(account.instagram, account.page.token, now)
              : null,
            facebook(account.page, now),
          ]),
        ),
      )
    )
      .flat()
      .filter((account) => account !== null);
    await env.KV.put(cacheKey, JSON.stringify(result), {
      expirationTtl: CACHE_SECONDS,
    });
    return result;
  },
};
