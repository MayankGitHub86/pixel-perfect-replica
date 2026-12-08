import { describe, expect, it } from "vitest";
import { createServices } from "@/lib/api/services";

describe("data layer safety rules", () => {
  const live = createServices("live");

  it("live mode without VITE_API_BASE_URL errors rather than returning synthetic data", async () => {
    await expect(live.listCandidates({})).rejects.toMatchObject({ status: 501 });
  });

  it("live mode without VITE_API_BASE_URL errors on job retry and Excel sync", async () => {
    await expect(live.retryJob("JOB-9001")).rejects.toMatchObject({ status: 501 });
    await expect(live.excelRun()).rejects.toMatchObject({ status: 501 });
  });
});
