import { describe, expect, it, vi } from "vitest";
import { clearOldStoredFiles, rawCutoff } from "@/lib/etaps/retention";

describe("rawCutoff", () => {
  it("is exactly N days before now", () => {
    expect(rawCutoff(new Date("2026-10-24T10:00:00Z"), 90).toISOString()).toBe("2026-07-26T10:00:00.000Z");
    expect(rawCutoff(new Date("2026-10-24T10:00:00Z"), 7).toISOString()).toBe("2026-10-17T10:00:00.000Z");
  });
});

describe("clearOldStoredFiles", () => {
  it("clears only the stored copy (raw) of uploads older than the cutoff, and returns the count", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 3 });
    const now = new Date("2026-10-24T10:00:00Z");
    const count = await clearOldStoredFiles({ reportUpload: { updateMany } } as never, now, 90);
    expect(count).toBe(3);
    expect(updateMany).toHaveBeenCalledTimes(1);
    const args = updateMany.mock.calls[0][0];
    expect(args.data).toEqual({ raw: null }); // nothing but the stored file
    expect(args.where.uploadedAt.lt).toEqual(rawCutoff(now, 90));
    expect(args.where.NOT).toEqual({ raw: null });
  });
});
