import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  ShieldWarningIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import {
  Btn,
  DataGrid,
  Favicon,
  PageFrame,
  PageHead,
  Panel,
  PanelHead,
  SectionMessage,
  Seg,
  fmtInt,
  type GridColumn,
} from "@/client/components/optic";
import {
  DashPanel,
  Ghost,
  MetaParts,
  PanelError,
  Stat,
  formatDay,
  formatSeenDay,
} from "@/client/features/dashboard/parts";
import { getToxicLinks, saveDisavowList } from "@/serverFunctions/toxicLinks";

type Result = Awaited<ReturnType<typeof getToxicLinks>>;
type Check = NonNullable<Result["check"]>;
type Row = Check["domains"][number];
type Filter = "toxic" | "suspicious" | "all";

// DataForSEO's spam score, 0–100. Toxic sites start out in the disavow file;
// suspicious ones are worth a look.
const TOXIC = 50;
const SUSPICIOUS = 30;
const DISAVOW_TOOL = "https://search.google.com/search-console/disavow-links";

function band(score: number) {
  if (score >= TOXIC) return "toxic";
  if (score >= SUSPICIOUS) return "suspicious";
  return "clean";
}

function downloadDisavow(site: string, domains: string[]) {
  const text = [
    `# Disavow file for ${site}, made in OpenSEO on ${new Date().toISOString().slice(0, 10)}`,
    ...domains.map((domain) => `domain:${domain}`),
    "",
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `disavow-${site}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

const columns: GridColumn<Row>[] = [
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
    id: "spam",
    header: "Spam score",
    width: "104px",
    align: "end",
    help: "DataForSEO spam score, 0–100: from 50 toxic, from 30 suspicious",
    cell: (row) => (
      <span
        className={
          band(row.spamScore) === "toxic"
            ? "font-medium text-[var(--o-bad)]"
            : band(row.spamScore) === "suspicious"
              ? "text-[var(--o-warn)]"
              : undefined
        }
      >
        {row.spamScore}
      </span>
    ),
  },
  {
    id: "backlinks",
    header: "Links",
    width: "80px",
    align: "end",
    help: "Links from this site to yours",
    cell: (row) => (row.backlinks === null ? "–" : fmtInt(row.backlinks)),
  },
  {
    id: "rank",
    header: "Authority",
    width: "96px",
    align: "end",
    hideBelow: 720,
    help: "DataForSEO domain rank, 0–100: higher is stronger",
    cell: (row) => (row.rank === null ? "–" : fmtInt(row.rank)),
  },
  {
    id: "seen",
    header: "First seen",
    width: "104px",
    align: "end",
    hideBelow: 860,
    cell: (row) => (row.firstSeen ? formatSeenDay(row.firstSeen) : "–"),
  },
];

/**
 * The sites linking to the project's site that look like spam, and the
 * disavow file for Google. A check costs about $0.05 (DataForSEO); the last
 * one is kept and shown for free.
 */
export function ToxicLinksPage({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["toxicLinks", projectId];
  const query = useQuery({
    queryKey,
    queryFn: () => getToxicLinks({ data: { projectId, refresh: false } }),
  });
  const check = useMutation({
    mutationFn: () => getToxicLinks({ data: { projectId, refresh: true } }),
    onSuccess: (result) => queryClient.setQueryData(queryKey, result),
  });
  const checked = query.data?.check;

  return (
    <div className="o-area-dashboard">
      <PageFrame
        head={
          <PageHead
            title="Toxic Links"
            description="Sites linking to you that look like spam, and the disavow file for Google. A check costs about $0.05."
            actions={
              checked ? (
                <Btn
                  size="sm"
                  pending={check.isPending}
                  onClick={() => check.mutate()}
                >
                  Check again
                </Btn>
              ) : null
            }
          />
        }
      >
        {query.isError || check.isError ? (
          <Panel>
            <PanelError
              title="Couldn't check your links"
              error={check.error ?? query.error}
              icon={WarningIcon}
              retrying={query.isFetching || check.isPending}
              onRetry={() =>
                check.isError ? check.mutate() : void query.refetch()
              }
            />
          </Panel>
        ) : !query.data ? (
          <Ghost width="100%" height={240} />
        ) : !checked ? (
          <Panel>
            <SectionMessage
              icon={ShieldWarningIcon}
              title="Not checked yet"
              actions={
                <Btn
                  variant="primary"
                  pending={check.isPending}
                  onClick={() => check.mutate()}
                >
                  Check {query.data.site} (~$0.05)
                </Btn>
              }
            >
              Lists every site linking to {query.data.site} with its spam score,
              so you can disavow the ones that could hurt it.
            </SectionMessage>
          </Panel>
        ) : (
          <ToxicResults
            key={checked.checkedAt}
            projectId={projectId}
            site={query.data.site}
            check={checked}
            disavowed={query.data.disavowed}
          />
        )}
      </PageFrame>
    </div>
  );
}

function ToxicResults({
  projectId,
  site,
  check,
  disavowed,
}: {
  projectId: string;
  site: string;
  check: Check;
  disavowed: string[];
}) {
  const queryClient = useQueryClient();
  const toxic = check.domains.filter((d) => band(d.spamScore) === "toxic");
  const suspicious = check.domains.filter(
    (d) => band(d.spamScore) === "suspicious",
  );
  const [filter, setFilter] = useState<Filter>(
    toxic.length ? "toxic" : suspicious.length ? "suspicious" : "all",
  );
  // A saved list is the owner's decision; until there is one, start with the
  // toxic sites.
  const [selected, setSelected] = useState(
    () => new Set(disavowed.length ? disavowed : toxic.map((d) => d.domain)),
  );
  const save = useMutation({
    mutationFn: (domains: string[]) =>
      saveDisavowList({ data: { projectId, domains } }),
    onSuccess: (domains) => {
      downloadDisavow(site, domains);
      void queryClient.invalidateQueries({
        queryKey: ["toxicLinks", projectId],
      });
    },
  });

  const rows =
    filter === "toxic"
      ? toxic
      : filter === "suspicious"
        ? suspicious
        : check.domains;
  const listed = check.totalDomains > check.domains.length;

  return (
    <div className="o-dash-grid">
      <DashPanel
        id="toxic-summary"
        wide
        title={site}
        icon={<ShieldWarningIcon className="o-dash-src-ic" aria-hidden />}
        meta={
          <MetaParts
            parts={[`Checked ${formatDay(check.checkedAt)}`, "DataForSEO"]}
          />
        }
      >
        <div className="o-dash-body">
          <dl className="o-dash-stats">
            <Stat label="Linking sites" value={fmtInt(check.totalDomains)} />
            <Stat label="Toxic" value={fmtInt(toxic.length)} />
            <Stat label="Suspicious" value={fmtInt(suspicious.length)} />
            <Stat
              label="In your disavow file"
              value={fmtInt(disavowed.length)}
            />
          </dl>
          <p className="mt-4 text-[13px] text-[var(--o-ink-2)]">
            Google ignores most spam links on its own. Disavow only links you
            didn&rsquo;t ask for that look paid or manipulative, or after a
            manual action. Upload the file in Google&rsquo;s disavow tool for
            the Search Console property of {site}; each upload replaces the
            last, so the file always carries your whole list.
            {listed
              ? ` Showing the ${fmtInt(check.domains.length)} spammiest sites.`
              : null}
          </p>
        </div>
      </DashPanel>

      <Panel className="o-wide">
        <PanelHead
          title="Linking sites"
          count={fmtInt(rows.length)}
          actions={
            <>
              <Seg
                size="sm"
                label="Show"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "toxic", label: `Toxic · ${toxic.length}` },
                  {
                    value: "suspicious",
                    label: `Suspicious · ${suspicious.length}`,
                  },
                  { value: "all", label: "All" },
                ]}
              />
              <a
                href={DISAVOW_TOOL}
                target="_blank"
                rel="noreferrer"
                className="o-btn o-btn-quiet o-sm"
              >
                <ArrowSquareOutIcon aria-hidden />
                Disavow tool
              </a>
              <Btn
                variant="primary"
                size="sm"
                icon={<DownloadSimpleIcon aria-hidden />}
                pending={save.isPending}
                disabled={!selected.size}
                onClick={() => save.mutate([...selected])}
                title="Saves the ticked sites as your disavow list and downloads the file"
              >
                Disavow file ({selected.size})
              </Btn>
            </>
          }
        />
        {save.isError ? (
          <p className="px-5 pb-3 text-[13px] text-[var(--o-bad)]">
            Couldn&rsquo;t save the disavow list. Try again.
          </p>
        ) : null}
        {rows.length ? (
          <DataGrid
            label="Linking sites"
            columns={columns}
            rows={rows}
            getRowId={(row) => row.domain}
            selection={{ selected, onChange: setSelected }}
          />
        ) : (
          <SectionMessage compact title="Nothing here">
            {filter === "all"
              ? "No site links to yours yet."
              : `No ${filter} sites link to ${site}.`}
          </SectionMessage>
        )}
      </Panel>
    </div>
  );
}
