import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { sortBy } from "remeda";
import {
  DataGrid,
  Difficulty,
  Favicon,
  INTENT_LABEL,
  IntentLabel,
  Panel,
  PanelHead,
  SectionMessage,
  Seg,
  fmtInt,
  type GridColumn,
  type GridSort,
} from "@/client/components/optic";
import type { getCompetitorGap } from "@/serverFunctions/gap";
import type { KeywordIntent } from "@/types/keywords";

type Gap = Awaited<ReturnType<typeof getCompetitorGap>>;
type GapKeyword = Gap["missing"][number];
type GapLink = Gap["links"][number];
export type GapTab = "missing" | "weaker" | "links";

// DataForSEO's spam score runs 0–100; from here a link is more likely to hurt.
const SPAM_WARN = 20;
// Ascending sorts start with the best position or easiest keyword.
const DEFAULT_DIR: Record<string, GridSort["dir"]> = { volume: "desc" };

/** Rows sorted by a column, those without a value for it last. */
function sortKeywords(rows: GapKeyword[], sort: GridSort | undefined) {
  if (!sort) return rows;
  const value = (row: GapKeyword) =>
    sort.field === "volume"
      ? row.volume
      : sort.field === "difficulty"
        ? row.difficulty
        : (row.competitors.find((c) => c.domain === sort.field)?.rank ?? null);
  return [
    ...sortBy(
      rows.filter((row) => value(row) !== null),
      [(row) => value(row) ?? 0, sort.dir],
    ),
    ...rows.filter((row) => value(row) === null),
  ];
}

function isIntent(value: string | null): value is KeywordIntent {
  return value !== null && Object.hasOwn(INTENT_LABEL, value);
}

/** The gap tables: missing and weaker keywords, and the link gap. */
export function GapResults({
  projectId,
  gap,
  tab,
  onTab,
}: {
  projectId: string;
  gap: Gap;
  tab: GapTab;
  onTab: (tab: GapTab) => void;
}) {
  const [sort, setSort] = useState<GridSort>();
  const onSort = (field: string) =>
    setSort((current) =>
      current?.field === field
        ? { field, dir: current.dir === "asc" ? "desc" : "asc" }
        : { field, dir: DEFAULT_DIR[field] ?? "asc" },
    );
  const positions: GridColumn<GapKeyword>[] = gap.compared.map((domain) => ({
    id: domain,
    header: (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Favicon domain={domain} />
        <span className="truncate">{domain}</span>
      </span>
    ),
    width: "minmax(96px, 150px)",
    align: "end",
    sortable: true,
    help: `${domain}'s position on Google. Sort to see its keywords first.`,
    cell: (row) => {
      const ranking = row.competitors.find((c) => c.domain === domain);
      if (!ranking?.rank) return <span className="o-nil">–</span>;
      return ranking.url ? (
        <a
          href={ranking.url}
          target="_blank"
          rel="noreferrer"
          title={ranking.url}
          className="hover:underline"
        >
          {ranking.rank}
        </a>
      ) : (
        ranking.rank
      );
    },
  }));
  const keywordColumns: GridColumn<GapKeyword>[] = [
    {
      id: "keyword",
      header: "Keyword",
      width: "minmax(200px, 1fr)",
      cell: (row) => (
        <Link
          to="/p/$projectId/keywords"
          params={{ projectId }}
          search={{ q: row.keyword }}
          className="truncate hover:underline"
          title="Research this keyword"
        >
          {row.keyword}
        </Link>
      ),
    },
    {
      id: "volume",
      header: "Volume",
      width: "88px",
      align: "end",
      sortable: true,
      help: "Average monthly Google searches",
      cell: (row) =>
        row.volume === null ? (
          <span className="o-nil">–</span>
        ) : (
          fmtInt(row.volume)
        ),
    },
    {
      id: "difficulty",
      header: "KD",
      width: "72px",
      sortable: true,
      help: "How hard it is to reach the top 10, 0–100",
      hideBelow: 720,
      cell: (row) => <Difficulty value={row.difficulty} />,
    },
    {
      id: "intent",
      header: "Intent",
      width: "128px",
      hideBelow: 900,
      cell: (row) =>
        isIntent(row.intent) ? (
          <IntentLabel intent={row.intent} />
        ) : (
          <span className="o-nil">–</span>
        ),
    },
    ...(tab === "weaker"
      ? [
          {
            id: "you",
            header: "You",
            width: "72px",
            align: "end" as const,
            help: "Your position on Google",
            cell: (row: GapKeyword) => row.yourRank ?? "–",
          },
        ]
      : []),
    ...positions,
  ];
  const linkColumns: GridColumn<GapLink>[] = [
    {
      id: "domain",
      header: "Linking site",
      width: "minmax(200px, 1fr)",
      cell: (row) => (
        <a
          href={`https://${row.domain}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-2 hover:underline"
        >
          <Favicon domain={row.domain} />
          <span className="truncate">{row.domain}</span>
        </a>
      ),
    },
    {
      id: "linksTo",
      header: "Links to",
      width: "minmax(140px, 260px)",
      cell: (row) => (
        <span className="truncate" title={row.linksTo.join(", ")}>
          {row.linksTo.length > 1
            ? `${row.linksTo.length} competitors`
            : row.linksTo[0]}
        </span>
      ),
    },
    {
      id: "rank",
      header: "Authority",
      width: "96px",
      align: "end",
      help: "DataForSEO domain rank, 0–1000: higher is stronger",
      cell: (row) => (row.rank === null ? "–" : fmtInt(row.rank)),
    },
    {
      id: "spam",
      header: "Spam",
      width: "80px",
      align: "end",
      help: "DataForSEO spam score, 0–100: a high score is a link to skip",
      cell: (row) =>
        row.spamScore === null ? (
          "–"
        ) : (
          <span
            className={
              row.spamScore >= SPAM_WARN ? "text-[var(--o-bad)]" : undefined
            }
          >
            {row.spamScore}
          </span>
        ),
    },
  ];

  const keywords = tab === "weaker" ? gap.weaker : gap.missing;
  return (
    <Panel>
      <PanelHead
        title="Gaps"
        actions={
          <Seg
            size="sm"
            label="Gap"
            value={tab}
            onChange={onTab}
            options={[
              { value: "missing", label: `Missing · ${gap.missing.length}` },
              { value: "weaker", label: `Weaker · ${gap.weaker.length}` },
              { value: "links", label: `Links · ${gap.links.length}` },
            ]}
          />
        }
      />
      <p className="px-5 pb-3 text-[13px] text-[var(--o-ink-2)]">
        {tab === "missing"
          ? `Keywords they rank for and ${gap.site} doesn't, the ones more of them share first.`
          : tab === "weaker"
            ? `Keywords you both rank for, where they rank higher than ${gap.site}.`
            : `Sites that link to them and not to ${gap.site}: outreach candidates, the ones linking to more of them first.${gap.spamHidden ? ` ${gap.spamHidden} spammy sites hidden.` : ""}`}
        {gap.failed.length ? ` Couldn't load: ${gap.failed.join(", ")}.` : null}
      </p>
      {tab === "links" ? (
        gap.links.length ? (
          <DataGrid
            label="Link gap"
            columns={linkColumns}
            rows={gap.links}
            getRowId={(row) => row.domain}
          />
        ) : (
          <SectionMessage compact title="No link gap">
            No site links to these competitors without also linking to you.
          </SectionMessage>
        )
      ) : keywords.length ? (
        <DataGrid
          label={tab === "weaker" ? "Weaker keywords" : "Missing keywords"}
          columns={keywordColumns}
          rows={sortKeywords(keywords, sort)}
          sort={sort}
          onSort={onSort}
          getRowId={(row) => row.keyword}
        />
      ) : (
        <SectionMessage compact title="No keyword gap">
          {tab === "weaker"
            ? "You rank at least as high as them on every keyword you share."
            : "You rank for every keyword they rank for."}
        </SectionMessage>
      )}
    </Panel>
  );
}
