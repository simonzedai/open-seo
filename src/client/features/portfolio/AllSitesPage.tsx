import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CaretRightIcon,
  FacebookLogoIcon,
  InstagramLogoIcon,
  MapPinIcon,
  SparkleIcon,
  StethoscopeIcon,
  TrendUpIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { Favicon, PageFrame, PageHead } from "@/client/components/optic";
import { percentChange } from "@/client/components/MetricsTable";
import {
  DashPanel,
  Delta,
  Ghost,
  MetaParts,
  PanelError,
  Stat,
  formatDay,
} from "@/client/features/dashboard/parts";
import { TrendLines } from "@/client/features/dashboard/TrendLines";
import {
  GoogleAnalyticsLogo,
  GoogleSearchConsoleLogo,
} from "@/client/features/integrations/GoogleProductLogos";
import {
  formatCount,
  formatPosition,
} from "@/client/features/search-performance/SearchPerformanceColumns";
import { getPortfolioOverview } from "@/serverFunctions/portfolio";
import { VisibilityHistoryPanel } from "./VisibilityHistoryPanel";
import { AUDIT_ISSUE_TYPES } from "@/shared/audit-issues";

type Overview = Awaited<ReturnType<typeof getPortfolioOverview>>;
type Site = Overview["sites"][number];
type Pair = { current: number | null; previous: number | null };

const VS = "vs the previous 28 days";

const ISSUE_TITLES: Record<string, string | undefined> = Object.fromEntries(
  Object.entries(AUDIT_ISSUE_TYPES).map(([key, value]) => [key, value.title]),
);

function issueTitle(issueType: string) {
  return ISSUE_TITLES[issueType] ?? issueType;
}
const CLICKS = [
  {
    key: "clicks",
    label: "Clicks",
    color: "var(--o-dash-c1)",
    format: formatCount,
  },
];

const diff = (pair: Pair) =>
  pair.current === null || pair.previous === null
    ? null
    : Math.round((pair.current - pair.previous) * 10) / 10;

const pct = (pair: Pair) => percentChange(pair.current, pair.previous);

const show = (value: number | null, format: (value: number) => string) =>
  value === null ? "–" : format(value);

/** Adds up one Search Console or GA4 number across the sites that have it. */
function total(sites: Site[], pick: (site: Site) => Pair | undefined): Pair {
  const pairs = sites.map(pick).filter((pair) => pair !== undefined);
  const add = (key: keyof Pair) =>
    pairs.length
      ? pairs.reduce((sum, pair) => sum + (pair[key] ?? 0), 0)
      : null;
  return { current: add("current"), previous: add("previous") };
}

/** Daily clicks summed across sites. Every site covers the same 28 days. */
function dailyClicks(sites: Site[]) {
  const byDate = new Map<string, number>();
  for (const site of sites)
    for (const day of site.search?.daily ?? [])
      byDate.set(day.date, (byDate.get(day.date) ?? 0) + day.clicks);
  return [...byDate].map(([date, clicks]) => ({ date, clicks }));
}

/**
 * Every site in the workspace on one page: the totals across all of them,
 * then a card per site with its headline numbers against the previous period.
 * Each card opens that site's own dashboard.
 */
export function AllSitesPage() {
  const query = useQuery({
    queryKey: ["portfolioOverview"],
    queryFn: () => getPortfolioOverview(),
    staleTime: 10 * 60_000,
  });

  return (
    <div className="o-area-dashboard">
      <PageFrame
        head={
          <PageHead
            title="All sites"
            description="The last 28 days against the 28 before, for every site. Uses no credits."
          />
        }
      >
        {query.isError ? (
          <section className="o-panel o-thick o-cast">
            <PanelError
              title="Couldn't load your sites"
              error={query.error}
              icon={WarningIcon}
              retrying={query.isFetching}
              onRetry={() => void query.refetch()}
            />
          </section>
        ) : !query.data ? (
          <div className="o-dash-grid">
            <Ghost width="100%" height={320} />
            <Ghost width="100%" height={320} />
          </div>
        ) : (
          <div className="o-dash-grid">
            <Totals sites={query.data.sites} />
            {query.data.sites.map((site) => (
              <SiteCard key={site.projectId} site={site} />
            ))}
            <VisibilityHistoryPanel sites={query.data.sites} />
          </div>
        )}
      </PageFrame>
    </div>
  );
}

function Totals({ sites }: { sites: Site[] }) {
  const searched = sites.filter((site) => site.search);
  const clicks = total(searched, (site) => site.search?.clicks);
  const impressions = total(searched, (site) => site.search?.impressions);
  const sessions = total(
    sites.filter((site) => site.organic),
    (site) => site.organic?.sessions,
  );
  const daily = dailyClicks(sites);

  return (
    <DashPanel
      id="all-sites"
      wide
      title="All sites"
      icon={<GoogleSearchConsoleLogo className="size-4" />}
      meta={
        <MetaParts
          parts={[
            `${sites.length} ${sites.length === 1 ? "site" : "sites"}`,
            `${searched.length} with Search Console`,
          ]}
        />
      }
    >
      <div className="o-dash-body">
        <dl className="o-dash-stats">
          <Stat
            label="Clicks"
            value={show(clicks.current, formatCount)}
            nil={clicks.current === null}
          >
            {clicks.current === null ? null : (
              <Delta change={pct(clicks)} label={VS} />
            )}
          </Stat>
          <Stat
            label="Impressions"
            value={show(impressions.current, formatCount)}
            nil={impressions.current === null}
          >
            {impressions.current === null ? null : (
              <Delta change={pct(impressions)} label={VS} />
            )}
          </Stat>
          <Stat
            label="Organic sessions"
            value={show(sessions.current, formatCount)}
            nil={sessions.current === null}
          >
            {sessions.current === null ? null : (
              <Delta change={pct(sessions)} label={VS} />
            )}
          </Stat>
        </dl>
        {daily.length ? (
          <TrendLines
            series={CLICKS}
            data={daily}
            label="Daily clicks from Google Search, all sites"
          />
        ) : (
          <div className="o-dash-chart-empty">
            Connect Search Console on a site to see its clicks here.
          </div>
        )}
      </div>
    </DashPanel>
  );
}

function SiteCard({ site }: { site: Site }) {
  const { search, organic, rankings, ai, local, audit, social } = site;
  return (
    <DashPanel
      id={`site-${site.projectId}`}
      title={site.name}
      icon={site.domain ? <Favicon domain={site.domain} /> : undefined}
      meta={site.domain && site.domain !== site.name ? site.domain : undefined}
      action={
        <Link
          to="/p/$projectId"
          params={{ projectId: site.projectId }}
          className="o-btn o-btn-quiet o-sm o-dash-link"
        >
          Dashboard
          <CaretRightIcon aria-hidden />
        </Link>
      }
    >
      <div className="o-dash-body">
        <dl className="o-dash-stats">
          <Stat
            label="Clicks"
            value={search ? show(search.clicks.current, formatCount) : "–"}
            nil={!search}
          >
            {search ? <Delta change={pct(search.clicks)} label={VS} /> : null}
          </Stat>
          <Stat
            label="Avg. position"
            value={search ? show(search.position.current, formatPosition) : "–"}
            nil={!search?.position.current}
          >
            {search ? (
              <Delta
                change={diff(search.position)}
                unit=""
                lowerIsBetter
                label={VS}
              />
            ) : null}
          </Stat>
          <Stat
            label="Organic sessions"
            value={organic ? show(organic.sessions.current, formatCount) : "–"}
            nil={!organic}
          >
            {organic ? (
              <Delta change={pct(organic.sessions)} label={VS} />
            ) : null}
          </Stat>
        </dl>

        {search?.daily.some((day) => day.clicks > 0) ? (
          <TrendLines
            series={CLICKS}
            data={search.daily}
            label={`Daily clicks from Google Search for ${site.name}`}
          />
        ) : null}

        <ul className="mt-4 flex flex-col gap-2 border-t border-[var(--o-line)] pt-4">
          {!search ? (
            <Fact icon={<GoogleSearchConsoleLogo className="size-4" />}>
              Search Console isn&rsquo;t connected
            </Fact>
          ) : null}
          {!organic ? (
            <Fact icon={<GoogleAnalyticsLogo className="size-4" />}>
              Google Analytics isn&rsquo;t connected
            </Fact>
          ) : null}
          {rankings ? (
            <Fact icon={<TrendUpIcon aria-hidden />}>
              <span>
                {rankings.top10.current} of {rankings.keywords} keywords in the
                top 10 ({rankings.top3.current} in the top 3)
              </span>
              <Delta
                change={diff(rankings.top10)}
                unit=""
                label="Keywords in the top 10, vs a week earlier"
              />
            </Fact>
          ) : null}
          {ai ? (
            <Fact icon={<SparkleIcon aria-hidden />}>
              <span>
                Mentioned in{" "}
                {show(ai.mentionRate.current, (rate) =>
                  String(Math.round(rate)),
                )}
                % of AI answers
              </span>
              <Delta
                change={diff(ai.mentionRate)}
                unit=" pts"
                label="AI answer mentions, vs the previous 28 days"
              />
            </Fact>
          ) : null}
          {local ? (
            <Fact icon={<MapPinIcon aria-hidden />}>
              <span>
                {local.businessName}: top 3 on{" "}
                {show(local.top3Percent.current, String)}% of the map
              </span>
              <Delta
                change={diff(local.top3Percent)}
                unit=" pts"
                label="Map points in the top 3, vs the check before"
              />
            </Fact>
          ) : null}
          {social?.map((account) => (
            <Fact
              key={account.url}
              icon={
                account.network === "instagram" ? (
                  <InstagramLogoIcon aria-hidden />
                ) : (
                  <FacebookLogoIcon aria-hidden />
                )
              }
            >
              <span>
                <a
                  href={account.url}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  {account.name}
                </a>
                : {show(account.followers, formatCount)} followers · reach{" "}
                {show(account.reach.current, formatCount)}
              </span>
              <Delta
                change={pct(account.reach)}
                label="Accounts reached, vs the previous 28 days"
              />
            </Fact>
          ))}
          {audit ? (
            <Fact icon={<StethoscopeIcon aria-hidden />}>
              <span>
                {audit.topIssue
                  ? `${issueTitle(audit.topIssue.issueType)}: ${audit.topIssue.count} pages`
                  : "No issues found"}{" "}
                <span className="text-[var(--o-ink-3)]">
                  · audit {formatDay(audit.startedAt)}
                </span>
              </span>
            </Fact>
          ) : null}
          {site.failed.length ? (
            <Fact icon={<WarningIcon aria-hidden />}>
              Couldn&rsquo;t load {site.failed.join(", ")}
            </Fact>
          ) : null}
        </ul>
      </div>
    </DashPanel>
  );
}

function Fact({
  icon,
  children,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-2 text-[13px] text-[var(--o-ink-2)]">
      <span className="flex size-4 shrink-0 items-center justify-center text-[var(--o-ink-3)]">
        {icon}
      </span>
      {children}
    </li>
  );
}
