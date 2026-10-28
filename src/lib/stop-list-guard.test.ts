import { describe, expect, it, vi } from "vitest";
import { assertNoStopListHistory } from "@/lib/stop-list-guard";

const db = (n: number) => ({ stopListEntry: { count: vi.fn().mockResolvedValue(n) } });

describe("assertNoStopListHistory", () => {
  it("lets a script go on when no customer has Stop list history", async () => {
    await expect(assertNoStopListHistory(db(0), "all")).resolves.toBeUndefined();
    await expect(assertNoStopListHistory(db(0), "seed")).resolves.toBeUndefined();
  });
  it("stops with a plain message, before anything is deleted", async () => {
    await expect(assertNoStopListHistory(db(3), "all")).rejects.toThrow(/Stopped before deleting anything: 3 Stop list entries belong to these customers/);
    await expect(assertNoStopListHistory(db(1), "seed")).rejects.toThrow(/1 Stop list entry belongs to sample customers.*never deleted.*Nothing was changed/);
  });
  it("only looks at sample customers when the script only deletes those", async () => {
    const fake = db(0);
    await assertNoStopListHistory(fake, "seed");
    expect(fake.stopListEntry.count).toHaveBeenCalledWith({ where: { customer: { source: "SEED" } } });
    const all = db(0);
    await assertNoStopListHistory(all, "all");
    expect(all.stopListEntry.count).toHaveBeenCalledWith(undefined);
  });
});
