import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Btn } from "@/client/components/optic";
import { AppBanner } from "@/client/layout/AppBanner";
import {
  getSelfHostOpsStatus,
  startSelfHostUpdate,
} from "@/serverFunctions/selfHostOps";

const RELEASES_URL = "https://github.com/every-app/open-seo/releases";
const STATUS_QUERY_KEY = ["selfhost-ops", "status"];
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// Tells a self-host operator when a newer OpenSEO release is out (and starts
// the update), how an update is going, and when the scheduled database backup
// has stopped running.
export function SelfHostOpsBanner() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: STATUS_QUERY_KEY,
    queryFn: () => getSelfHostOpsStatus(),
    staleTime: 60 * MINUTE_MS,
    refetchOnWindowFocus: false,
    // Follow a running update until it finishes or fails.
    refetchInterval: (query) =>
      query.state.data?.updateRun?.status === "running" ? 20_000 : false,
  });
  const updateMutation = useMutation({
    mutationFn: () => startSelfHostUpdate(),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY }),
    onError: () => toast.error("We couldn't start the update."),
  });
  if (!data) return null;

  const { updateRun } = data;
  const running = updateRun?.status === "running";
  const backupDays = data.overdueBackupAt
    ? Math.floor((Date.now() - Date.parse(data.overdueBackupAt)) / DAY_MS)
    : null;
  const updateButton =
    data.newerVersion && data.canStartUpdate && !running ? (
      <Btn
        variant="primary"
        size="sm"
        pending={updateMutation.isPending}
        onClick={() => updateMutation.mutate()}
      >
        {updateRun?.status === "failed" ? "Try again" : "Update now"}
      </Btn>
    ) : null;

  return (
    <>
      {backupDays !== null ? (
        <AppBanner variant="warning">
          The last database backup ran {backupDays} days ago. Check the backup
          workflow in GitHub Actions.
        </AppBanner>
      ) : null}
      {running ? (
        <AppBanner variant="info">
          Updating OpenSEO — started{" "}
          {Math.max(
            0,
            Math.round((Date.now() - Date.parse(updateRun.at)) / MINUTE_MS),
          )}{" "}
          min ago. It backs up the database first and takes about 10 minutes.{" "}
          <a href={updateRun.runUrl} target="_blank" rel="noreferrer">
            Follow progress
          </a>
        </AppBanner>
      ) : null}
      {updateRun?.status === "failed" ? (
        <AppBanner variant="destructive">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              The last update failed: {updateRun.reason ?? "unknown error"}.{" "}
              <a href={updateRun.runUrl} target="_blank" rel="noreferrer">
                See what happened
              </a>
            </span>
            {updateButton}
          </div>
        </AppBanner>
      ) : null}
      {data.newerVersion && !running && updateRun?.status !== "failed" ? (
        <AppBanner variant="info">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              OpenSEO v{data.newerVersion} is available — this server runs v
              {data.currentVersion}.{" "}
              <a
                href={`${RELEASES_URL}/tag/v${data.newerVersion}`}
                target="_blank"
                rel="noreferrer"
              >
                See what&rsquo;s new
              </a>
            </span>
            {updateButton}
          </div>
        </AppBanner>
      ) : null}
    </>
  );
}
