import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { sortBy } from "remeda";
import { ChartLineIcon, WarningIcon } from "@phosphor-icons/react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Seg, fmtInt } from "@/client/components/optic";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/client/components/ui/chart";
import {
  DashPanel,
  Ghost,
  PanelError,
} from "@/client/features/dashboard/parts";
import { Legend, TrendLines } from "@/client/features/dashboard/TrendLines";
import { getVisibilityHistory } from "@/serverFunctions/portfolio";

type History = Awaited<ReturnType<typeof getVisibilityHistory>>;
type Metric = "keywords" | "top10" | "traffic";

const METRICS: { value: Metric; label: string }[] = [
  { value: "keywords", label: "Keywords" },
  { value: "top10", label: "In the top 10" },
  { value: "traffic", label: "Est. traffic" },
];
const COMPETITOR_COLORS = [
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];
// A competitor many times the site's size flattens every other line.
const COMPARABLE_RATIO = 20;
const DEFAULT_COMPETITORS = 4;

const BACKLINK_SERIES = [
  {
    key: "referringDomains",
    label: "Referring domains",
    color: "var(--o-dash-c1)",
    format: fmtInt,
  },
  {
    key: "backlinks",
    label: "Backlinks",
    color: "var(--o-dash-c2)",
    format: fmtInt,
  },
];

function latest(
  months: History["visibility"][number]["months"],
  metric: Metric,
) {
  return months.at(-1)?.[metric] ?? 0;
}

/** The competitors closest to the site's size, up to four. */
function comparableCompetitors(history: History) {
  const own = history.visibility.find((v) => v.domain === history.site);
  const ownSize = Math.max(1, own ? latest(own.months, "keywords") : 1);
  const candidates = history.visibility
    .filter((v) => v.domain !== history.site)
    .map((v) => ({ domain: v.domain, size: latest(v.months, "keywords") }))
    .filter((c) => c.size > 0 && c.size <= ownSize * COMPARABLE_RATIO);
  return sortBy(candidates, (c) => Math.abs(Math.log(c.size / ownSize)))
    .slice(0, DEFAULT_COMPETITORS)
    .map((c) => c.domain);
}

function monthLabel(month: string) {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString(undefined, {
    month: "short",
    year: "2-digit",
  });
}

/**
 * How a site's Google visibility and backlinks moved month by month, beside
 * its competitors. The first look at a site fetches each domain's history once
 * (paid, DataForSEO); after that it reads the stored months.
 */
export function VisibilityHistoryPanel({
  sites,
}: {
  sites: { projectId: string; name: string; domain: string | null }[];
}) {
  const withDomain = sites.filter((site) => site.domain);
  const [projectId, setProjectId] = useState(withDomain[0]?.projectId ?? "");
  const query = useQuery({
    queryKey: ["visibilityHistory", projectId],
    queryFn: () => getVisibilityHistory({ data: { projectId } }),
    enabled: Boolean(projectId),
    staleTime: 60 * 60_000,
  });
  if (!withDomain.length) return null;

  return (
    <DashPanel
      id="visibility-history"
      wide
      title="Visibility over time"
      icon={<ChartLineIcon className="o-dash-src-ic" aria-hidden />}
      action={
        <Seg
          size="sm"
          label="Site"
          value={projectId}
          onChange={setProjectId}
          options={withDomain.map((site) => ({
            value: site.projectId,
            label: site.name,
          }))}
        />
      }
    >
      {query.isError ? (
        <PanelError
          title="Couldn't load the history"
          error={query.error}
          icon={WarningIcon}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !query.data ? (
        <div className="o-dash-body">
          <p className="text-[13px] text-[var(--o-ink-2)]">
            Loading. The first time for a site fetches each competitor&rsquo;s
            history, which can take a minute.
          </p>
          <Ghost width="100%" height={240} />
        </div>
      ) : (
        <HistoryCharts key={projectId} history={query.data} />
      )}
    </DashPanel>
  );
}

function HistoryCharts({ history }: { history: History }) {
  const [metric, setMetric] = useState<Metric>("keywords");
  const [shown, setShown] = useState(() => comparableCompetitors(history));
  const competitors = history.visibility.filter(
    (v) => v.domain !== history.site,
  );
  const lines = [history.site, ...shown].filter((domain) =>
    history.visibility.some((v) => v.domain === domain),
  );

  // Recharts keys by position (d0, d1, …): domains contain dots, which CSS
  // custom properties named after them can't.
  const config: ChartConfig = Object.fromEntries(
    lines.map((domain, index) => [
      `d${index}`,
      {
        label: domain,
        color:
          index === 0
            ? "var(--o-dash-c1)"
            : COMPETITOR_COLORS[(index - 1) % COMPETITOR_COLORS.length],
      },
    ]),
  );
  const months = sortBy(
    [
      ...new Set(
        history.visibility.flatMap((v) => v.months.map((m) => m.month)),
      ),
    ],
    (month) => month,
  );
  const data = months.map((month) => ({
    month: monthLabel(month),
    ...Object.fromEntries(
      lines.map((domain, index) => [
        `d${index}`,
        history.visibility
          .find((v) => v.domain === domain)
          ?.months.find((m) => m.month === month)?.[metric] ?? null,
      ]),
    ),
  }));

  const toggle = (domain: string) =>
    setShown((current) =>
      current.includes(domain)
        ? current.filter((d) => d !== domain)
        : [...current, domain],
    );

  return (
    <div className="o-dash-body">
      <div className="o-dash-chart-head">
        <h3 className="o-sub-title">Google visibility by month</h3>
        <Seg
          size="sm"
          label="Measure"
          value={metric}
          onChange={setMetric}
          options={METRICS}
        />
      </div>
      {data.length ? (
        <ChartContainer config={config} className="h-64">
          <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickLine={false} axisLine={false} />
            <YAxis tickLine={false} axisLine={false} width={44} />
            <ChartTooltip content={<ChartTooltipContent />} />
            {lines.map((_, index) => (
              <Line
                key={index}
                dataKey={`d${index}`}
                stroke={`var(--color-d${index})`}
                strokeWidth={index === 0 ? 3 : 1.5}
                dot={false}
                connectNulls
              />
            ))}
          </LineChart>
        </ChartContainer>
      ) : (
        <div className="o-dash-chart-empty">
          No Google visibility data for this site yet.
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <DomainToggle domain={history.site} color="var(--o-dash-c1)" on />
        {competitors.map((c) => {
          const index = lines.indexOf(c.domain);
          return (
            <DomainToggle
              key={c.domain}
              domain={c.domain}
              color={index > 0 ? config[`d${index}`]?.color : undefined}
              on={index > 0}
              onToggle={() => toggle(c.domain)}
              title={`${fmtInt(latest(c.months, metric))} last month`}
            />
          );
        })}
      </div>

      {history.backlinks?.length ? (
        <>
          <div className="o-dash-chart-head mt-6">
            <h3 className="o-sub-title">Backlinks of {history.site}</h3>
            <Legend series={BACKLINK_SERIES} />
          </div>
          <TrendLines
            series={BACKLINK_SERIES}
            data={history.backlinks.map((m) => ({
              date: `${m.month}-01`,
              referringDomains: m.referringDomains,
              backlinks: m.backlinks,
            }))}
            label={`Backlinks and referring domains of ${history.site} by month`}
          />
        </>
      ) : null}

      {history.failed.length ? (
        <p className="mt-3 text-[13px] text-[var(--o-ink-2)]">
          Couldn&rsquo;t load: {history.failed.join(", ")}
        </p>
      ) : null}
    </div>
  );
}

/** A domain's line on the chart: lit with its line colour when shown. */
export function DomainToggle({
  domain,
  color,
  on,
  onToggle,
  title,
}: {
  domain: string;
  color?: string;
  on: boolean;
  onToggle?: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={!onToggle}
      onClick={onToggle}
      title={title}
      className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium ${
        on
          ? "border-[var(--o-line-2)] bg-[var(--o-raised)] text-[var(--o-ink)]"
          : "border-[var(--o-line)] text-[var(--o-ink-3)]"
      } ${onToggle ? "cursor-pointer" : "cursor-default"}`}
    >
      <span
        aria-hidden
        className="size-2 rounded-full"
        style={{ background: on ? color : "var(--o-line-2)" }}
      />
      {domain}
    </button>
  );
}
