import { useQuery } from "@tanstack/react-query";
import { AppBanner } from "@/client/layout/AppBanner";
import { getSelfHostOpsStatus } from "@/serverFunctions/selfHostOps";

const RELEASES_URL = "https://github.com/every-app/open-seo/releases";
const DAY_MS = 24 * 60 * 60 * 1000;

// Tells a self-host operator when a newer OpenSEO release is out, and when the
// scheduled database backup has stopped running.
export function SelfHostOpsBanner() {
  const { data } = useQuery({
    queryKey: ["selfhost-ops", "status"],
    queryFn: () => getSelfHostOpsStatus(),
    staleTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  if (!data) return null;

  const backupDays = data.overdueBackupAt
    ? Math.floor((Date.now() - Date.parse(data.overdueBackupAt)) / DAY_MS)
    : null;

  return (
    <>
      {backupDays !== null ? (
        <AppBanner variant="warning">
          The last database backup ran {backupDays} days ago. Check the backup
          workflow in GitHub Actions.
        </AppBanner>
      ) : null}
      {data.newerVersion ? (
        <AppBanner variant="info">
          OpenSEO v{data.newerVersion} is available — this server runs v
          {data.currentVersion}.{" "}
          <a
            href={`${RELEASES_URL}/tag/v${data.newerVersion}`}
            target="_blank"
            rel="noreferrer"
          >
            See what&rsquo;s new
          </a>
        </AppBanner>
      ) : null}
    </>
  );
}
