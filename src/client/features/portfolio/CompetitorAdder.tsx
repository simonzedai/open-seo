import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon, SparkleIcon } from "@phosphor-icons/react";
import { Btn, Favicon, fmtInt } from "@/client/components/optic";
import { useContextUpdate } from "@/client/features/projects/project-context/shared";
import { suggestGapCompetitors } from "@/serverFunctions/gap";

/**
 * Add competitors to the project without leaving the page: by hand, or from
 * the sites Google ranks beside the site (paid, ~$0.02, kept 30 days).
 */
export function CompetitorAdder({
  projectId,
  listed,
}: {
  projectId: string;
  listed: string[];
}) {
  const queryClient = useQueryClient();
  const update = useContextUpdate(projectId);
  const [domain, setDomain] = useState("");
  const suggest = useMutation({
    mutationFn: () => suggestGapCompetitors({ data: { projectId } }),
  });

  const add = (value: string, onDone?: () => void) =>
    update.mutate([{ addCompetitors: [{ domain: value.trim() }] }], {
      onSuccess: () => {
        onDone?.();
        void queryClient.invalidateQueries({
          queryKey: ["gapCompetitors", projectId],
        });
      },
    });
  const suggestions = suggest.data?.filter((s) => !listed.includes(s.domain));

  return (
    <div className="border-t border-[var(--o-line)] px-5 py-4">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (domain.trim()) add(domain, () => setDomain(""));
        }}
      >
        <input
          className="o-input h-8"
          style={{ width: "16rem", maxWidth: "100%" }}
          placeholder="competitor.gr"
          aria-label="Competitor's website"
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
        />
        <Btn
          type="submit"
          size="sm"
          icon={<PlusIcon aria-hidden />}
          pending={update.isPending}
          disabled={!domain.trim()}
        >
          Add competitor
        </Btn>
        <Btn
          size="sm"
          variant="quiet"
          icon={<SparkleIcon aria-hidden />}
          pending={suggest.isPending}
          onClick={() => suggest.mutate()}
          title="The sites Google ranks beside yours, by keywords you share. About $0.02, then free for 30 days."
        >
          Suggest from Google
        </Btn>
        <span className="flex-1" />
        <Link
          to="/p/$projectId/context"
          params={{ projectId }}
          hash="cx-competitors"
          className="text-[12px] text-[var(--o-ink-2)] hover:underline"
        >
          Edit or remove in Context
        </Link>
      </form>

      {suggest.isError ? (
        <p className="mt-3 text-[13px] text-[var(--o-bad)]">
          Couldn&rsquo;t load suggestions. Try again.
        </p>
      ) : suggestions ? (
        suggestions.length ? (
          <ul className="mt-3 divide-y divide-[var(--o-line)]">
            {suggestions.map((s) => (
              <li
                key={s.domain}
                className="flex items-center gap-3 py-2 text-[13px]"
              >
                <Favicon domain={s.domain} />
                <a
                  href={`https://${s.domain}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 truncate font-medium hover:underline"
                >
                  {s.domain}
                </a>
                <span className="text-[var(--o-ink-2)]">
                  shares {s.sharedKeywords} keywords
                  {s.totalKeywords === null
                    ? ""
                    : ` · ${fmtInt(s.totalKeywords)} in total`}
                </span>
                <span className="flex-1" />
                <Btn
                  size="sm"
                  icon={<PlusIcon aria-hidden />}
                  disabled={update.isPending}
                  onClick={() => add(s.domain)}
                >
                  Add
                </Btn>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[13px] text-[var(--o-ink-2)]">
            No other sites rank beside yours yet.
          </p>
        )
      ) : null}
    </div>
  );
}
