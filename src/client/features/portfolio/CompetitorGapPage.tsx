import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MagnifyingGlassIcon, WarningIcon } from "@phosphor-icons/react";
import {
  Btn,
  PageFrame,
  PageHead,
  Panel,
  PanelHead,
  SectionMessage,
} from "@/client/components/optic";
import {
  Ghost,
  PanelError,
  formatDay,
} from "@/client/features/dashboard/parts";
import { getCompetitorGap, getGapCompetitors } from "@/serverFunctions/gap";
import { GapResults, type GapTab } from "./GapResults";
import { DomainToggle } from "./VisibilityHistoryPanel";

const MAX_COMPETITORS = 3;

/**
 * What competitors have that the site doesn't: keywords they rank for and the
 * site doesn't, keywords where they rank higher, and the sites that link to
 * them but not to the site. Each competitor costs about $0.06 the first time
 * in a month (DataForSEO); comparing again within the month is free.
 */
export function CompetitorGapPage({ projectId }: { projectId: string }) {
  const competitors = useQuery({
    queryKey: ["gapCompetitors", projectId],
    queryFn: () => getGapCompetitors({ data: { projectId } }),
  });

  return (
    <PageFrame
      head={
        <PageHead
          title="Competitor Gap"
          description="Keywords and links your competitors have and you don't. About $0.06 per competitor, then free for 30 days."
        />
      }
    >
      {competitors.isError ? (
        <Panel>
          <PanelError
            title="Couldn't load your competitors"
            error={competitors.error}
            icon={WarningIcon}
            retrying={competitors.isFetching}
            onRetry={() => void competitors.refetch()}
          />
        </Panel>
      ) : competitors.data === undefined ? (
        <Ghost width="100%" height={160} />
      ) : competitors.data === null ? (
        <Panel>
          <SectionMessage
            title="Add your website first"
            actions={
              <Link
                to="/p/$projectId/settings"
                params={{ projectId }}
                className="o-btn o-btn-primary"
              >
                Open settings
              </Link>
            }
          >
            The gap compares your website with your competitors&rsquo;.
          </SectionMessage>
        </Panel>
      ) : competitors.data.competitors.length === 0 ? (
        <Panel>
          <SectionMessage
            title="No competitors yet"
            actions={
              <Link
                to="/p/$projectId/context"
                params={{ projectId }}
                className="o-btn o-btn-primary"
              >
                Add competitors
              </Link>
            }
          >
            Add the sites you compete with to the project&rsquo;s context, then
            compare them here.
          </SectionMessage>
        </Panel>
      ) : (
        <GapWorkspace projectId={projectId} {...competitors.data} />
      )}
    </PageFrame>
  );
}

function GapWorkspace({
  projectId,
  site,
  competitors,
}: {
  projectId: string;
  site: string;
  competitors: { domain: string; comparedAt: string | null }[];
}) {
  const queryClient = useQueryClient();
  // Competitors compared this month open already chosen: showing them is free.
  const [chosen, setChosen] = useState(() =>
    competitors
      .filter((c) => c.comparedAt)
      .slice(0, MAX_COMPETITORS)
      .map((c) => c.domain),
  );
  const [requested, setRequested] = useState(chosen);
  const [tab, setTab] = useState<GapTab>("missing");

  const gap = useQuery({
    queryKey: ["competitorGap", projectId, requested],
    queryFn: async () => {
      const result = await getCompetitorGap({
        data: { projectId, competitors: requested },
      });
      void queryClient.invalidateQueries({
        queryKey: ["gapCompetitors", projectId],
      });
      return result;
    },
    enabled: requested.length > 0,
    staleTime: 60 * 60_000,
  });

  const toggle = (domain: string) =>
    setChosen((current) =>
      current.includes(domain)
        ? current.filter((d) => d !== domain)
        : [...current, domain],
    );
  const unchanged =
    chosen.length === requested.length &&
    chosen.every((d) => requested.includes(d));
  const newCost = chosen.filter(
    (d) => !competitors.find((c) => c.domain === d)?.comparedAt,
  ).length;

  return (
    <>
      <Panel>
        <PanelHead
          title={`Compare ${site} with`}
          count={`${chosen.length} of ${MAX_COMPETITORS}`}
          actions={
            <Btn
              variant="primary"
              size="sm"
              icon={<MagnifyingGlassIcon aria-hidden />}
              pending={gap.isFetching}
              disabled={!chosen.length || (unchanged && gap.isSuccess)}
              onClick={() => setRequested(chosen)}
            >
              {newCost
                ? `Find gaps (~$${(newCost * 0.06).toFixed(2)})`
                : "Find gaps"}
            </Btn>
          }
        />
        <div className="flex flex-wrap gap-2 px-5 pb-5">
          {competitors.map((c) => {
            const on = chosen.includes(c.domain);
            return (
              <DomainToggle
                key={c.domain}
                domain={c.domain}
                color="var(--o-accent)"
                on={on}
                onToggle={
                  on || chosen.length < MAX_COMPETITORS
                    ? () => toggle(c.domain)
                    : undefined
                }
                title={
                  c.comparedAt
                    ? `Compared ${formatDay(c.comparedAt)}: free until next month`
                    : "Not compared yet: about $0.06"
                }
              />
            );
          })}
        </div>
      </Panel>

      {!requested.length ? null : gap.isError ? (
        <Panel>
          <PanelError
            title="Couldn't find the gaps"
            error={gap.error}
            icon={WarningIcon}
            retrying={gap.isFetching}
            onRetry={() => void gap.refetch()}
          />
        </Panel>
      ) : !gap.data ? (
        <Ghost width="100%" height={360} />
      ) : (
        <GapResults
          projectId={projectId}
          gap={gap.data}
          tab={tab}
          onTab={setTab}
        />
      )}
    </>
  );
}
