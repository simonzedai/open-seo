import { beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => new Map<string, string>());
vi.mock("cloudflare:workers", () => ({
  env: {
    KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => void kv.set(key, value),
    },
  },
}));
vi.mock("../../../../package.json", () => ({ version: "0.1.9" }));

import { SelfHostOpsService } from "./SelfHostOpsService";

const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-02T12:00:00Z");

beforeEach(() => {
  kv.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ version: "0.1.9" })),
  );
});

describe("SelfHostOpsService.getStatus", () => {
  it("compares versions numerically, so 0.1.10 is newer than 0.1.9", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ version: "0.1.10" }));

    const status = await SelfHostOpsService.getStatus(NOW);

    expect(status.newerVersion).toBe("0.1.10");
  });

  it("flags a backup only once it is more than a day and a half old", async () => {
    const backupAt = (hoursAgo: number) =>
      JSON.stringify({ at: new Date(NOW - hoursAgo * HOUR_MS).toISOString() });

    kv.set("selfhost-ops:last-backup", backupAt(30));
    expect(
      (await SelfHostOpsService.getStatus(NOW)).overdueBackupAt,
    ).toBeNull();

    kv.set("selfhost-ops:last-backup", backupAt(40));
    expect((await SelfHostOpsService.getStatus(NOW)).overdueBackupAt).toBe(
      new Date(NOW - 40 * HOUR_MS).toISOString(),
    );
  });

  it("reports an update that stopped reporting progress as failed", async () => {
    kv.set(
      "selfhost-ops:update-run",
      JSON.stringify({
        status: "running",
        at: new Date(NOW - HOUR_MS).toISOString(),
        runUrl: "https://github.com/owner/repo/actions/runs/1",
      }),
    );

    const { updateRun } = await SelfHostOpsService.getStatus(NOW);

    expect(updateRun?.status).toBe("failed");
  });
});
